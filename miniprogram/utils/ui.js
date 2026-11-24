const api = require('./api')
const offlineMethods = [{id:'offline', name:'线下收款'}]
const methods = [...offlineMethods, {id:'balance', name:'会员余额'}]
const offlineIds = new Set(['offline','cash','offlineWechat','card','other'])
const isOfflineMethod = id => offlineIds.has(id)
function isOfflineEntry({method, kind}) {
  return kind !== 'wechat' && (isOfflineMethod(method) || (!method && kind === 'offline'))
}
function methodName(method, kind) {
  if (method === 'wechat' || kind === 'wechat') return '微信支付'
  if (isOfflineEntry({method, kind})) return '线下收款'
  if (method === 'balance') return '会员余额'
  return method || ''
}
const business = {booking:'订场',group:'团课',open:'畅打',event:'赛事',trial:'体验课',balance:'余额调整',balanceAdjust:'余额调整',membership:'会员办理',courseGrant:'课程发放',courseRevoke:'课程收回',courseAdjust:'课程调整'}
const kinds = {offline:'线下实收',wechat:'微信实收',balance:'余额消费',refund:'退款',adjust:'手动余额调整'}
const money = cents => (Number(cents || 0)/100).toFixed(2)
function cents(input) {
  const text = String(input).trim()
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) throw new Error('请输入金额，最多两位小数')
  const n = Math.round(Number(text)*100)
  if (!Number.isSafeInteger(n)) throw new Error('金额超出范围')
  return n
}
const today = () => new Date(Date.now() + 8*3600000).toISOString().slice(0,10)
// Use the dashboard business date when opening a daily view across midnight.
function viewDate(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const timestamp = Date.parse(value + 'T00:00:00Z')
    if (Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0,10) === value) return value
  }
  return today()
}
const dateTime = ms => ms ? new Date(ms+8*3600000).toISOString().slice(0,16).replace('T',' ') : ''
const notice = error => wx.showModal({title:'操作提示',content:error.message || String(error),showCancel:false})
const confirm = (title,content) => new Promise(resolve=>wx.showModal({title,content,success:r=>resolve(r.confirm),fail:()=>resolve(false)}))
const ok = title => wx.showToast({title,icon:'success'})
async function guard(page,fn) {
  if (page.data.busy) return
  page.setData({busy:true})
  try { return await fn() } catch (err) { notice(err) } finally { page.setData({busy:false}) }
}
function protectedPage() {
  if (api.session().actor) return true
  wx.reLaunch({url:'/pages/dashboard/index'})
  return false
}
function input(e) { this.setData({[e.currentTarget.dataset.key]:e.detail.value}) }
const times = Array.from({length:49},(_,i)=>String(Math.floor(i/2)).padStart(2,'0')+':'+(i%2?'30':'00'))
module.exports = {methods,offlineMethods,isOfflineMethod,isOfflineEntry,business,kinds,money,cents,today,viewDate,dateTime,methodName,notice,confirm,ok,guard,protectedPage,input,times}
