const {test} = require('node:test')
const assert = require('node:assert/strict')
const {makeHarness} = require('./support')
const {payments,gateway,isOrderMaintenance} = require('../cloudfunctions/ops/wechat-pay')

test('订单维护识别定时器复用的微信上下文，拒绝客户端同名参数', () => {
  const event = {Type:'Timer',TriggerName:'tennisOrderMaintenance'}
  assert.equal(isOrderMaintenance(event, 'timer', 'previous-user'),true)
  assert.equal(isOrderMaintenance(event, 'timer', undefined),true)
  assert.equal(isOrderMaintenance({...event,userInfo:{}}, 'timer', 'caller'),false)
  assert.equal(isOrderMaintenance({...event,TRIGGER_SRC:'timer'}, undefined, 'caller'),false)
  assert.equal(isOrderMaintenance({...event,action:'session.open'}, 'timer', 'caller'),false)
  assert.equal(isOrderMaintenance({...event,TriggerName:'other'}, 'timer', undefined),false)
  assert.equal(isOrderMaintenance(event, 'api', undefined),false)
})
const begin = Date.parse('2026-11-26T12:00:00+08:00')
async function checkout() {
  let now = begin
  const state = {state:'NOTPAY'}, refunds = []
  const channel = {checkConfig(){}, prepay:async () => ({paySign:'signed'}),
    receipt:async () => state, close:async () => {state.state='CLOSED'},
    requestRefund:async row => {refunds.push(row.id)}, refunded:async () => ({status:'SUCCESS',completedAt:begin+86400000})}
  const h = makeHarness({
    members:[{id:'m',name:'小林',openid:'owner',balance:0}],
    courts:[{id:'c',name:'一号场',number:'1',open:'08:00',close:'22:00',storeId:'a'}],
    prices:[{id:'p',storeId:'a',start:'08:00',end:'22:00',price:4000}]
  })
  const input = {date:'2026-11-27',courtId:'c',start:'16:00',end:'16:30',expectedDue:4000}
  const {id} = await h.run('customer.holdBooking',input,{now})
  const pay = payments(h.storage,channel,()=>now)
  function paid() { Object.assign(state,{state:'SUCCESS',transactionId:'wx123',openid:'owner',paidAt:begin+60000}) }
  return {...h,pay,id,input,paid,state,refunds,clock:value=>{now=value}}
}

test('微信查单确认、重复回调、原路退回均可与订单和日报勾稽',async () => {
  const h = await checkout()
  await assert.rejects(h.pay.start('other',h.id,'a'),/该订单/)
  await assert.rejects(h.pay.syncOwn('owner',h.id,'b'),/该订单/)
  assert.deepEqual(await h.pay.start('owner',h.id,'a'),{payment:{paySign:'signed'}})
  assert.equal((await h.pay.sync(h.id)).status,'pending')
  h.paid()
  h.state.openid='another'
  await assert.rejects(h.pay.sync(h.id),/付款身份/)
  h.state.openid='owner'
  await Promise.all([h.pay.sync(h.id),h.pay.sync(h.id)])
  assert.equal((await h.db.get('orders',h.id)).received,4000)
  await h.run('customer.cancelOrder',{id:h.id},{now:begin+120000})
  await h.pay.maintain()
  await h.pay.sync(h.id)
  const order = await h.db.get('orders',h.id)
  assert.equal(order.refundStatus,'refunded')
  assert.equal(h.refunds.length,1)
  assert.equal((await h.db.list('ledger',{kind:'refund'}))[0].day,'2026-11-27')
  assert.deepEqual((await h.db.list('ledger')).map(e=>[e.kind,e.amount,e.refId]),[['wechat',4000,h.id],['refund',4000,h.id]])
})

test('超时释放后发生微信迟到通知，记录实收和退款并保留后来者的时段',async () => {
  const h = await checkout()
  await h.pay.start('owner',h.id,'a')
  h.clock(begin+310000)
  h.state.state='USERPAYING'
  await h.pay.maintain()
  assert.equal((await h.run('customer.orders',{id:h.id},{now:begin+310000})).rows[0].status,'verifying')
  const other = await h.run('booking.create',{...h.input,guestName:'后来者',method:'offline',received:4000},{now:begin+320000})
  h.paid()
  await h.pay.sync(h.id)
  assert.equal((await h.db.get('orders',h.id)).status,'cancelled')
  assert.equal((await h.db.get('orders',h.id)).refundStatus,'refunded')
  assert.equal((await h.db.list('resourceDays'))[0].slots['16:00'].refId,other.id)
})

test('截止前已付款，渠道稍后确认时仍可使用尚未转售的场地',async () => {
  const h = await checkout()
  await h.pay.start('owner',h.id,'a')
  h.clock(begin+310000)
  h.state.state='USERPAYING'
  await h.pay.maintain()
  h.paid()
  await h.pay.maintain()
  assert.equal((await h.db.get('orders',h.id)).status,'confirmed')
  assert.equal((await h.db.list('ledger')).length,1)
})

test('仅采信渠道查单的商户、订单和金额，退款受理后继续查询到账状态',async () => {
  const order = {id:'o',due:9000,received:9000,createdAt:begin,expiresAt:begin+300000}
  const base = {returnCode:'SUCCESS',resultCode:'SUCCESS',subMchId:'m',outTradeNo:'o'}
  const result = {...base,tradeState:'SUCCESS',totalFee:'9000',transactionId:'tx',timeEnd:'20261126120000',subOpenid:'payer'}
  let status = 'PROCESSING'
  const api = gateway({
    unifiedOrder:async p => {assert.equal(p.tradeType,'JSAPI');assert.equal(p.timeStart,'20261126120000');assert.equal(p.timeExpire,'20261126120500');assert.equal(p.subOpenid,'payer');assert.equal(p.subAppid,'miniapp');return {...base,payment:{paySign:'s'}}},
    queryOrder:async () => result,
    refund:async p => {assert.equal(p.refundFee,9000);assert.equal(p.outRefundNo,'Ro');return base},
    queryRefund:async () => ({...base,refundCount:1,outRefundNo_0:'Ro',refundFee_0:9000,refundStatus_0:status,refundSuccessTime_0:status==='SUCCESS'?'2026-11-27 12:00:00':''})
  },{subMchId:'m',envId:'env'})
  assert.deepEqual(await api.prepay(order,'payer','miniapp'),{paySign:'s'})
  assert.equal((await api.receipt(order)).paidAt,begin)
  result.totalFee=89
  await assert.rejects(api.receipt(order),/金额/)
  await api.requestRefund(order)
  assert.deepEqual(await api.refunded(order),{status:'PROCESSING',completedAt:null})
  status='SUCCESS'
  assert.deepEqual(await api.refunded(order),{status:'SUCCESS',completedAt:begin+86400000})
})
