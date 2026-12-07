const api = require('../../utils/api')
const ui = require('../../utils/ui')

function phoneAuthorizationError({errMsg,errno,code}) {
  const errorNumber = /^-?\d{1,9}$/.test(String(errno)) ? String(errno) : ''
  let reason = (typeof errMsg === 'string' ? errMsg : '').replace(/^getPhoneNumber:\s*/i,'').trim()
  if (typeof code === 'string' && code) reason = reason.split(code).join('***')
  reason = reason.replace(/\b1[3-9]\d{9}\b/g,'***').slice(0,160)
  let message = '微信未能授权手机号。'
  if (errorNumber === '1400001') message = '当前小程序的手机号验证额度不足，请联系门店。'
  else if (errMsg === 'getPhoneNumber:ok' && !code) message = '微信已返回授权成功，但未提供注册所需的手机号凭证。'
  const details = [message]
  if (errorNumber) details.push('微信错误码：'+errorNumber)
  if (reason && reason !== 'ok') details.push('微信返回：'+reason)
  if (!errorNumber && (!reason || reason === 'fail')) details.push('微信未提供具体错误码。')
  return new Error(details.join('\n'))
}

Component({
  properties:{promptOnEntry:Boolean,themeStyle:String},
  data:{visible:false,busy:false},
  lifetimes:{
    attached() { if (this.properties.promptOnEntry) this.openPrompt() },
    detached() { this.pendingEntry = null }
  },
  pageLifetimes:{
    hide() { this.pendingEntry = null }
  },
  methods:{
    async enterMemberPage(url) {
      if (this.pendingEntry || this.data.visible || this.data.busy) return
      const entry = {url}
      this.pendingEntry = entry
      try {
        const {registered} = await api.call('customer.registrationStatus')
        if (this.pendingEntry !== entry) return
        if (registered) await wx.navigateTo({url})
        else this.openPrompt()
      } catch (error) {
        if (this.pendingEntry === entry) ui.notice(error)
      } finally {
        if (this.pendingEntry === entry) this.pendingEntry = null
      }
    },
    openPrompt() { this.setData({visible:true}) },
    dismiss() { this.setData({visible:false}) },
    authorize(e) {
      return ui.guard(this,async () => {
        const detail = e.detail || {}
        const {code,errMsg = ''} = detail
        if (/\buser\s+(?:deny|denied|cancel(?:led|ed)?)\b|^getPhoneNumber:(?:fail[\s:]+)?cancel$/i.test(errMsg)) {
          this.dismiss()
          return
        }
        if (errMsg !== 'getPhoneNumber:ok' || !code) throw phoneAuthorizationError(detail)
        await api.call('customer.register',{phoneCode:code})
        this.dismiss()
        ui.ok('注册成功')
        this.triggerEvent('registered')
      })
    }
  }
})
