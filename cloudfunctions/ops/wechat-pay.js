'use strict'

const {randomBytes} = require('crypto')
const {memberFor} = require('./customer-account')
const booking = require('./booking')
const commerce = () => require('./customer-commerce')
const {chinaDay} = require('./service')

function isOrderMaintenance(event, triggerSource, openid) {
  if (event.Type !== 'Timer' || event.TriggerName !== 'tennisOrderMaintenance' || event.action || event.userInfo) return false
  // SCF can retain the last WeChat OPENID on a warm timer invocation.
  // Only the platform trigger source can override it, never a client-supplied field.
  return triggerSource === 'timer' || (!triggerSource && !openid)
}

function chinaStamp(ms) {
  return new Date(ms + 8*3600000).toISOString().slice(0,19).replace(/[-:T]/g,'')
}
function paymentTime(stamp) {
  const match = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(stamp || '')
  if (!match) throw new Error('微信支付时间无效')
  const [,y,m,d,h,min,s] = match
  const time = Date.parse(y+'-'+m+'-'+d+'T'+h+':'+min+':'+s+'+08:00')
  if (!Number.isFinite(time) || chinaStamp(time) !== stamp) throw new Error('微信支付时间无效')
  return time
}

function gateway(cloudPay, {subMchId, envId}) {
  function checkConfig() {
    if (!subMchId || !envId) throw new Error('门店尚未配置微信支付，请使用会员余额或联系门店')
  }
  function params() {
    checkConfig()
    return {subMchId, nonceStr:randomBytes(16).toString('hex')}
  }
  function success(response) {
    if (response?.returnCode !== 'SUCCESS' || response.resultCode !== 'SUCCESS') throw new Error('微信支付渠道暂未确认，请稍后重试')
    return response
  }
  return {
    checkConfig,
    async prepay(order,openid,appId) {
      const result = success(await cloudPay.unifiedOrder({...params(), envId, functionName:'ops', body:'网球场馆预约', tradeType:'JSAPI',
        timeStart:chinaStamp(order.createdAt),
        outTradeNo:order.id, subOpenid:openid, subAppid:appId, spbillCreateIp:'127.0.0.1', totalFee:order.due, timeExpire:chinaStamp(order.expiresAt)}))
      if (!result.payment?.paySign) throw new Error('微信支付参数尚未生成，请重试')
      return result.payment
    },
    async receipt(order) {
      const result = await cloudPay.queryOrder({...params(), outTradeNo:order.id})
      // wx-server-sdk overrides errCode with the SDK transport result.
      if (result?.returnCode === 'SUCCESS' && result.resultCode === 'FAIL' &&
        (result.errCode === 'ORDERNOTEXIST' || /订单不存在|order\s*not\s*exist/i.test(result.errCodeDes || ''))) return {state:'MISSING'}
      success(result)
      if (result.subMchId !== subMchId || result.outTradeNo !== order.id ||
        (order.wechatAppId && result.subAppid !== order.wechatAppId)) throw new Error('微信交易单号或商户信息不匹配')
      if (result.tradeState !== 'SUCCESS') return {state:result.tradeState}
      if (!result.transactionId || !result.subOpenid || Number(result.totalFee) !== order.due) throw new Error('微信交易金额或付款信息不匹配')
      return {state:'SUCCESS',transactionId:result.transactionId,openid:result.subOpenid,paidAt:paymentTime(result.timeEnd)}
    },
    async close(order) {
      success(await cloudPay.closeOrder({...params(),outTradeNo:order.id}))
    },
    async requestRefund(order) {
      const trade = order.transactionId ? {transactionId:order.transactionId} : {outTradeNo:order.id}
      success(await cloudPay.refund({...params(), ...trade, outRefundNo:'R'+order.id,
        totalFee:order.received, refundFee:order.received}))
    },
    async refunded(order) {
      const outRefundNo = 'R'+order.id
      const result = success(await cloudPay.queryRefund({...params(),outRefundNo}))
      if (result.outTradeNo !== order.id || result.subMchId !== subMchId) throw new Error('微信退款单号或商户信息不匹配')
      const refunds = result.refundList || Array.from({length:Number(result.refundCount) || 0},(_,i) => ({
        outRefundNo:result['outRefundNo_'+i], refundStatus:result['refundStatus_'+i], refundFee:result['refundFee_'+i],
        refundSuccessTime:result['refundSuccessTime_'+i]
      }))
      const refund = refunds.find(r => r.outRefundNo === outRefundNo)
      if (!refund || Number(refund.refundFee) !== order.received) throw new Error('微信退款金额或单号不匹配')
      const stamp = refund.refundSuccessTime?.replace(/[-: ]/g,'')
      return {status:refund.refundStatus, completedAt:stamp ? paymentTime(stamp) : null}
    }
  }
}

function payments(storage, channel, clock = Date.now) {
  const context = (db, order, now) => ({db, now, today:chinaDay(now), storeId:order.storeId,
    actor:{id:'wechat-pay',name:'微信支付',role:'system'}})
  async function own(db,openid,id,storeId) {
    const member = openid && await memberFor(db,openid)
    const order = member && typeof id === 'string' && id && await db.get('orders',id)
    if (!order || order.memberId !== member.id || order.storeId !== storeId) throw new Error('无法办理该订单')
    return order
  }

  async function start(openid,id,storeId,appId) {
    channel.checkConfig()
    const order = await storage.transaction(async db => {
      const row = await own(db,openid,id,storeId)
      if (!row.due || row.status !== 'pending' || row.expiresAt <= clock() || !(await commerce().canConfirm(context(db,row,clock()),row))) {
        throw new Error('订单已关闭或无需微信支付，请刷新订单')
      }
      if (!row.wechatStarted) await db.put('orders',id,{...row,wechatStarted:true,wechatSync:true,wechatAppId:appId || ''})
      return row
    })
    return {payment:await channel.prepay(order,openid,appId)}
  }

  async function recordReceipt(id,receipt) {
    await storage.transaction(async db => {
      let row = await db.get('orders',id)
      if (!row?.wechatStarted || row.transactionId === receipt.transactionId) return
      const member = await db.get('members',row.memberId)
      if (!member || receipt.openid !== member.openid || row.transactionId) throw new Error('微信付款身份或交易号不一致')
      const now = clock()
      const ctx = {...context(db,row,receipt.paidAt), observedAt:now}
      if (await commerce().canConfirm(ctx,row)) {
        row = await commerce().confirmPending(ctx,row,'wechat')
      } else {
        // A released slot may already have a new owner. Keep the receipt and refund the original transaction.
        if (row.status === 'pending') row = await booking.cancelPaidOrder(context(db,row,now),row,'付款确认时预约已关闭')
        if (row.status !== 'cancelled') throw new Error('订单支付状态异常，请联系门店核对')
        row = {...row,method:'wechat',received:row.due,refundStatus:'pending'}
        await booking.ledger(ctx,row,'wechat',row.received,'预约关闭后收到微信付款')
      }
      await db.put('orders',id,{...row,transactionId:receipt.transactionId,paidAt:receipt.paidAt,wechatSync:false})
    })
  }

  async function refund(row) {
    if (!row.wechatRefundSubmitted) {
      await channel.requestRefund(row)
      await storage.transaction(async db => {
        const current = await db.get('orders',row.id)
        await db.put('orders',row.id,{...current,wechatRefundSubmitted:true})
      })
    }
    const {status,completedAt} = await channel.refunded(row)
    if (status === 'PROCESSING' || status === 'CHANGE') {
      if (status === 'CHANGE') console.error('微信退款需要商户核对',row.id)
      return
    }
    await storage.transaction(async db => {
      const current = await db.get('orders',row.id)
      if (current.refundStatus !== 'pending') return
      if (status !== 'SUCCESS') {
        if (status !== 'REFUNDCLOSE') throw new Error('未知微信退款状态，请核对')
        await db.put('orders',row.id,{...current,refundStatus:'failed'})
        return
      }
      const ctx = context(db,current,completedAt || clock())
      await booking.ledger(ctx,current,'refund',current.received,'微信原路退款')
      await db.put('orders',row.id,{...current,refundStatus:'refunded',refundedAt:ctx.now,refundedBy:ctx.actor.id})
    })
  }

  async function sync(id) {
    let row = await storage.db.get('orders',id)
    if (!row) throw new Error('订单不存在')
    if (row.wechatSync) {
      const receipt = await channel.receipt(row)
      if (receipt.state === 'SUCCESS') await recordReceipt(id,receipt)
      else {
        let closed = receipt.state === 'CLOSED' || receipt.state === 'REVOKED' ||
          (receipt.state === 'MISSING' && clock() > row.expiresAt + 900000)
        if (receipt.state === 'NOTPAY' && clock() >= row.expiresAt) {
          await channel.close(row)
          closed = true
        }
        if (closed) await storage.transaction(async db => {
          const current = await db.get('orders',id)
          if (current.wechatSync) await db.put('orders',id,{...current,wechatSync:false})
        })
      }
    }
    row = await storage.db.get('orders',id)
    if (row.method === 'wechat' && row.status === 'cancelled' && row.refundStatus === 'pending') await refund(row)
    const {status,refundStatus} = await storage.db.get('orders',id)
    return {status,refundStatus}
  }

  async function syncOwn(openid,id,storeId) {
    await own(storage.db,openid,id,storeId)
    return sync(id)
  }

  async function maintain() {
    const pending = await storage.db.list('orders',{status:'pending'})
    const processing = await storage.db.list('orders',{wechatSync:true})
    const refunds = await storage.db.list('orders',{method:'wechat',refundStatus:'pending'})
    // Rotate attempted records so a failed channel request cannot starve other customers.
    const byId = new Map([...processing,...refunds].map(o => [o.id,o]))
    const due = [...byId.values()].sort((a,b) => (a.wechatCheckedAt || 0)-(b.wechatCheckedAt || 0)).slice(0,12)
    for (let i=0;i<due.length;i+=4) {
      await Promise.all(due.slice(i,i+4).map(async row => {
        try { await sync(row.id) } catch (error) { console.error('微信交易核对失败',row.id,error.message) }
        await storage.transaction(async db => {
          const current = await db.get('orders',row.id)
          if (current?.wechatSync || current?.refundStatus === 'pending') await db.put('orders',row.id,{...current,wechatCheckedAt:clock()})
        })
      }))
    }
    for (const row of pending.filter(o => o.expiresAt && o.expiresAt <= clock() && (!o.wechatSync || due.some(d => d.id === o.id))).slice(0,80)) {
      await storage.transaction(async db => {
        const current = await db.get('orders',row.id)
        // The five-minute lock has lapsed. Preserve an unresolved payment until the provider can confirm or close it.
        if (current?.status === 'pending' && !current.wechatSync) await commerce().expirePending(context(db,current,clock()),current)
      })
    }
  }
  return {start,sync,syncOwn,maintain}
}

module.exports = {gateway,payments,isOrderMaintenance}
