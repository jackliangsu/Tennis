let current = {actor:null,stores:[],storeId:''}
const listeners = new Set()
function updateSession(next) {
  current = next
  listeners.forEach(listener => listener())
}
function onSessionChange(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const receiptActions = new Set([
  'booking.create', 'activities.enroll', 'activities.createTrial',
  'management.adjustBalance', 'management.setMembership', 'management.grant'
])
const inFlight = new Map()
let pending = null
function session() { return current }
function id() { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + '-' + Math.random().toString(36).slice(2) }
async function invoke(action,payload,storeId,requestId) {
  if (!wx.cloud) throw new Error('请使用支持云开发的微信版本')
  let response
  try {
    response = await wx.cloud.callFunction({name:'ops',data:{action,payload,storeId,requestId}})
  } catch (err) {
    const message = action === 'customer.home' ? '暂时无法读取场馆信息，请稍后重试' :
      '未能连接云工作台，请检查网络、AppID、云环境和 ops 云函数部署状态'
    throw Object.assign(new Error(message), {retryable:true, cause:err})
  }
  const result = response.result
  if (!result || !result.ok) {
    const error = new Error(result && result.message || '云服务未返回有效结果')
    error.definitive = result && !result.retryable
    error.retryable = result?.retryable === true
    if (action === 'management.saveDesk' && error.definitive && error.message === '未知操作') {
      error.message = '当前云环境缺少门店前台保存接口，请联系管理员核对 ops 云函数的部署版本。'
    }
    if (action.startsWith('home.') && error.definitive && error.message === '未知操作') {
      error.message = '当前云环境尚未提供首页运营接口，请更新 ops 云函数后重试。'
    }
    throw error
  }
  return result.data
}
async function submitAdminGrant(payload,storeId,requestId) {
  const identity = await invoke('session.open',{},'','')
  const invalid = message => Object.assign(new Error(message),{definitive:true})
  if (identity.actor?.role !== 'merchant') throw invalid('此操作需要商户管理员权限')
  if (payload.role !== 'merchant' && payload.role !== 'manager') throw invalid('管理授权仅支持商户管理员和门店管理员')
  if (payload.role === 'manager' && (!payload.storeId || payload.storeId !== storeId ||
    !identity.stores.some(store => store.id === storeId))) throw invalid('请选择有效的所属门店')
  // Deployed versions use the request's store for the binding. Keep the same
  // write action and request ID when a response is lost or the server is updated.
  return invoke('management.saveStaff',{...payload,merchantScope:true},storeId,requestId)
}
// A page can resume briefly while WeChat is restarting its cloud connection.
// Only retry reads, and stop as soon as their page or store is no longer current.
const readRetryDelays = [400, 1000]
async function retryRead(read, isCurrent) {
  for (let attempt = 0; isCurrent(); attempt++) {
    try {
      return await read()
    } catch (error) {
      if (!isCurrent()) return
      if (!error.retryable || attempt >= readRetryDelays.length) throw error
      await new Promise(resolve => setTimeout(resolve, readRetryDelays[attempt]))
    }
  }
}
async function open(isCurrent = () => true) {
  const data = await retryRead(() => invoke('session.open',{},'',''), isCurrent)
  if (!isCurrent()) return current
  const stored = wx.getStorageSync('tennis.store')
  const selected = data.stores.find(s => s.id === stored) || data.stores[0]
  updateSession({...data,storeId:selected ? selected.id : ''})
  return current
}
function selectStore(id) {
  if (!current.stores.some(s=>s.id===id)) throw new Error('没有此门店的权限')
  wx.setStorageSync('tennis.store',id)
  updateSession({...current,storeId:id})
}
// Store only a fingerprint and request ID, so a lost response can be retried after reopening.
function signature(input) {
  let a = 2166136261, b = 5381
  for (let i=0;i<input.length;i++) {
    const c = input.charCodeAt(i)
    a = Math.imul(a ^ c,16777619)
    b = Math.imul(b,33) ^ c
  }
  return a.toString(36) + '.' + b.toString(36)
}
function call(action,payload={},options={}) {
  const storeId = options.storeId ?? (action.startsWith('customer.') ? '' : current.storeId)
  // 'other' is the generic offline value accepted by both cloud versions.
  // Keep it stable in the request fingerprint, including retries across a deployment.
  if (payload.method === 'offline' && receiptActions.has(action)) payload = {...payload, method:'other'}
  const key = signature(JSON.stringify([current.openid,storeId,action,payload,options.requestId]))
  if (inFlight.has(key)) return inFlight.get(key)
  if (!pending) pending = wx.getStorageSync('tennis.requests') || {}
  const requestId = options.requestId || pending[key] || id()
  pending[key] = requestId
  wx.setStorageSync('tennis.requests',pending)
  function clear() { delete pending[key]; wx.setStorageSync('tennis.requests',pending) }
  const submission = action === 'management.saveAdmin'
    ? submitAdminGrant(payload,storeId,requestId)
    : invoke(action,payload,storeId,requestId)
  const promise = submission.then(result=>{clear(); return result},err=>{
    if (err.definitive) clear()
    throw err
  }).finally(()=>inFlight.delete(key))
  inFlight.set(key,promise)
  return promise
}
module.exports = {call,session,open,selectStore,onSessionChange,id,retryRead}
