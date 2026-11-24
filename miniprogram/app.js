const { envId } = require('./config')

App({
  onLaunch() {
    if (wx.cloud) wx.cloud.init(envId ? { env: envId, traceUser: true } : { traceUser: true })
  }
})
