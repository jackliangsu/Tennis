const crypto = require('crypto')
const { merchantProfile } = require('./management')
const { auditFields } = require('./audit')
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
const chinaDay = time => new Date(time + 8 * 3600000).toISOString().slice(0, 10)
function storeSummary({ id, name, enabled }) { return { id, name, enabled: enabled !== false } }
const requiresEnabledStore = new Set([
  'booking.quote', 'booking.create', 'activities.create', 'activities.quote', 'activities.enroll',
  'activities.createTrial', 'management.adjustBalance', 'management.setMembership', 'management.grant'
])
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]))
  return value
}
function modules() { return [require('./system'), require('./booking'), require('./activities'), require('./management'), require('./dashboard'), require('./home-settings'), require('./skins'),
  require('./customer-account'), require('./customer-home'), require('./customer-teaching'), require('./customer-commerce')] }

function createService(storage, { bootstrapOpenid = '', clock = Date.now, verifyPhone, verifyAvatar, domains = modules() } = {}) {
  const actions = new Map(domains.flatMap(d => Object.entries(d.actions)))
  const writes = new Set(domains.flatMap(d => d.writes))
  async function firstOwner(db) {
    if (bootstrapOpenid) return bootstrapOpenid
    const target = await db.get('meta','bootstrapTarget')
    return target && target.openid
  }
  return async function dispatch(openid, event) {
    if (!openid) throw new Error('请从微信小程序打开工作台')
    const {action, storeId = '', payload = {}, requestId = ''} = event
    if (action === 'session.identity') return { openid }
    const now = clock()
    if (action === 'session.open') {
      const [actor,profile] = await Promise.all([storage.db.get('staff',openid),merchantProfile(storage.db)])
      const merchantName = profile.name
      if (!actor || actor.enabled === false || !['merchant','manager','desk'].includes(actor.role)) {
        return { openid, merchantName, actor: null, stores: [], canBootstrap: openid === await firstOwner(storage.db) && !(await storage.db.get('meta','bootstrap')) }
      }
      const stores = actor.role === 'merchant'
        ? await storage.db.list('stores')
        : [await storage.db.get('stores', actor.storeId)].filter(Boolean).map(storeSummary)
      return { actor, stores, openid, merchantName, ...(actor.role === 'merchant' ? {merchantProfileVersion:profile.version} : {}),
        today: chinaDay(now), unifiedOfflinePayments: true }
    }
    if (!actions.has(action)) throw new Error('未知操作')
    if (typeof payload !== 'object' || !payload || Array.isArray(payload)) throw new Error('表单无效')
    const write = writes.has(action)
    if (write && !/^[\w-]{6,100}$/.test(requestId)) throw new Error('缺少有效的请求编号')
    const requestKey = digest(JSON.stringify([openid,action,storeId,requestId])).slice(0,32)
    const fingerprint = write && digest(JSON.stringify(canonical(payload)))
    // A transaction retry must reuse the result of the single-use WeChat credential.
    let registrationCheck
    const execute = async db => {
      const customer = action.startsWith('customer.')
      let member = null
      let actor = customer ? null : await db.get('staff',openid)
      let store = null
      const owner = action === 'system.bootstrap' ? await firstOwner(db) : ''
      if (customer) {
        member = await require('./customer-account').memberFor(db, openid)
        actor = {id:openid, name:member?.name || '访客', role:'customer'}
        store = storeId ? await db.get('stores',storeId) : null
      } else if (action === 'system.bootstrap') {
        if (openid !== owner) throw new Error('仅限指定首位管理员')
        actor = {id:openid,name:'首位管理员',role:'merchant',storeId:''}
      } else {
        if (!actor || actor.enabled === false || !['merchant','manager','desk'].includes(actor.role)) throw new Error('当前微信账号没有员工权限')
        if (actor.role !== 'merchant' && storeId !== actor.storeId) throw new Error('没有此门店的权限')
        store = storeId && await db.get('stores', storeId)
        if (!store) throw new Error('请选择有效门店')
        if (actor.role !== 'merchant') store = storeSummary(store)
      }
      let sequence = 0
      const isAdmin = actor.role === 'merchant' || actor.role === 'manager'
      const ctx = {
        db, actor, openid, member, isAdmin, storeId, store, now, today: chinaDay(now), bootstrapOpenid:owner,
        id: () => digest(requestKey + '.' + (++sequence)).slice(0,24),
        requireAdmin() { if (!isAdmin) throw new Error('此操作需要管理员权限') },
        requireMerchant() { if (actor.role !== 'merchant') throw new Error('此操作需要商户管理员权限') }
      }
      if (action === 'customer.register') {
        ctx.verifyPhone = () => {
          if (!registrationCheck) registrationCheck = verifyPhone(payload.phoneCode)
          return registrationCheck
        }
      }
      if (action === 'customer.updateProfile') ctx.verifyAvatar = verifyAvatar
      if (write) {
        const previous = await db.get('requests',requestKey)
        if (previous) {
          if (previous.fingerprint !== fingerprint || previous.role !== actor.role) throw new Error('请求编号已用于其他操作，请重新提交')
          return previous.result
        }
      }
      if (store?.enabled === false && requiresEnabledStore.has(action)) throw new Error('门店已停用，请在重新启用后办理')
      const result = (await actions.get(action)(ctx,payload)) ?? null
      if (!write) return result
      await db.put('requests',requestKey,{fingerprint,role:actor.role,result})
      await db.put('audit',requestKey,{refId:result?.id || payload.id || '',...auditFields(action,result,storeId),...ctx.auditDetails,
        actorId:openid,actorName:actor.name,day:ctx.today,createdAt:now})
      return result
    }
    return write ? storage.transaction(execute) : execute(storage.db)
  }
}
module.exports = {createService,chinaDay}
