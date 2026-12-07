const cloud = require('wx-server-sdk')
const { cloudStorage } = require('./storage')
const { createService } = require('./service')
const { verifyPhone, verifyAvatar } = require('./customer-account')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const {payments,gateway} = require('./wechat-pay')
const storage = cloudStorage(cloud.database())
const pay = payments(storage,gateway(cloud.cloudPay,{subMchId:process.env.TENNIS_PAY_SUB_MCH_ID,envId:process.env.TENNIS_PAY_ENV_ID}))
const dispatch = createService(storage, {
  bootstrapOpenid:process.env.TENNIS_ADMIN_OPENID,
  verifyPhone:code => verifyPhone(cloud,code), verifyAvatar:avatar => verifyAvatar(cloud,avatar)
})
exports.main = async event => {
  try {
    const {OPENID:openid, APPID:appId, SOURCE:source} = cloud.getWXContext()
    if (!openid && event.Type === 'Timer' && event.TriggerName === 'tennisOrderMaintenance') {
      await pay.maintain()
      return {ok:true}
    }
    // Notifications only identify work. Monetary state always comes from a server-side channel query.
    const tradeNo = event.outTradeNo || event.out_trade_no
    const refundNo = event.outRefundNo || event.out_refund_no
    if (!event.action && (source === 'wx_paycallback' || (!source && !openid)) && (tradeNo || refundNo)) {
      const id = tradeNo || String(refundNo).replace(/^R/,'')
      try {
        await pay.sync(id)
        return {errcode:0,errmsg:'ok'}
      } catch (error) {
        console.error('微信支付回调核对失败',id,error.message)
        return {errcode:1,errmsg:'retry'}
      }
    }
    let data
    if (event.action === 'customer.wechatPay') data = await pay.start(openid,event.payload?.id,event.storeId,appId)
    else if (event.action === 'customer.wechatSync') data = await pay.syncOwn(openid,event.payload?.id,event.storeId)
    else data = await dispatch(openid,event)
    return { ok:true, data }
  } catch (error) {
    console.error('ops',event.action,error)
    const message = String(error.message || '')
    const domainError = /^[\u3400-\u9fff]/.test(message)
    return { ok:false, message:domainError ? message : '云端操作失败，请检查部署状态或查看云函数日志', retryable:!domainError || !!error.retryRevision }
  }
}
