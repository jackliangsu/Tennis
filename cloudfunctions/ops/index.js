const cloud = require('wx-server-sdk')
const { cloudStorage } = require('./storage')
const { createService } = require('./service')
cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const dispatch = createService(cloudStorage(cloud.database()), { bootstrapOpenid: process.env.TENNIS_ADMIN_OPENID })
exports.main = async event => {
  try {
    const data = await dispatch(cloud.getWXContext().OPENID,event)
    return { ok:true, data }
  } catch (error) {
    console.error('ops',event.action,error)
    const message = String(error.message || '')
    const domainError = /^[\u3400-\u9fff]/.test(message)
    return { ok:false, message:domainError ? message : '云端操作失败，请检查部署状态或查看云函数日志', retryable:!domainError || !!error.retryRevision }
  }
}
