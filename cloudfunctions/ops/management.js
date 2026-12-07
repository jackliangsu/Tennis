'use strict'

const { requireStoreAddress } = require('./store-address')
const { auditRecord } = require('./audit')
const {paymentMethod} = require('./payment-methods')
const {profiles, forStore, localCourseCoaches, findCoach, mobile} = require('./coaches')

const {recordKey, image, contentBlocks} = require('./content')

const businessTypes = ['booking', 'group', 'open', 'event']
const defaults = { advanceDays: 7, cancelHours: { booking: 2, group: 2, open: 2, event: 24 } }

function ensure(condition, message) {
  if (!condition) throw new Error(message)
}

function label(value, title) {
  ensure(typeof value === 'string' && value.trim() && value.trim().length <= 150, '请填写有效的' + title)
  return value.trim()
}

function number(value, min, max, unit, title) {
  ensure(typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max &&
    Number.isSafeInteger(value / unit), title + '超出范围或精度不正确')
  return value
}

function date(value, title) {
  ensure(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value), '请填写' + title)
  const timestamp = Date.parse(value + 'T00:00:00Z')
  ensure(Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value, title + '无效')
  return value
}

async function required(ctx, collection, id, title) {
  ensure(typeof id === 'string' && id.length > 0, '请选择' + title)
  const item = await ctx.db.get(collection, id)
  ensure(item, title + '不存在')
  return item
}

function local(ctx, item) {
  ensure(item.storeId === ctx.storeId, '仅可管理当前门店的数据')
}

function publicMember(item) {
  const { id, name, number, balance = 0, levelId = '', expiresOn = '' } = item
  return { id, name, number, balance, levelId, expiresOn }
}

function stamp(ctx, memberId, business, refId, note) {
  return { storeId: ctx.storeId, day: ctx.today, createdAt: ctx.now, actorId: ctx.actor.id,
    actorName: ctx.actor.name || '', memberId, business, refId, note }
}

async function save(ctx, collection, id, fields) {
  const row = { ...fields, id }
  await ctx.db.put(collection, id, row)
  return row
}

async function change(ctx, common, before, after, holdingId = '') {
  await save(ctx, 'changes', ctx.id(), { ...common, before, after, holdingId })
}

async function receipt(ctx, common, p) {
  const amount = number(p.received === undefined ? 0 : p.received, 0, 999999999, 1, '实收金额')
  if (!amount) return
  ensure(paymentMethod(p.method) === 'offline', '请选择线下收款方式')
  await save(ctx, 'ledger', ctx.id(), { ...common, kind: 'offline', amount, method: 'offline' })
}

async function members(ctx, p) {
  const term = String(p.query || '').trim().toLowerCase()
  return (await ctx.db.list('members')).filter(item => !term ||
    [item.name, item.number].some(x => String(x || '').toLowerCase().includes(term))).slice(0, 50).map(publicMember)
}

async function memberDetail(ctx, p) {
  const member = await required(ctx, 'members', p.memberId, '会员')
  const filter = { memberId: member.id, storeId: ctx.storeId }
  const [holdings, changes, ledger] = await Promise.all(['holdings', 'changes', 'ledger'].map(c => ctx.db.list(c, filter)))
  const newest = (a, b) => (b.createdAt || 0) - (a.createdAt || 0)
  return { member: publicMember(member), holdings, changes: changes.sort(newest), ledger: ledger.sort(newest) }
}

async function adjustBalance(ctx, p) {
  ctx.requireAdmin()
  const member = await required(ctx, 'members', p.memberId, '会员')
  const delta = number(p.delta, -999999999, 999999999, 1, '余额变动金额')
  ensure(delta !== 0, '余额变动金额不能为零')
  const before = member.balance || 0
  const after = before + delta
  ensure(Number.isSafeInteger(after) && after >= 0, '余额不足')
  const common = stamp(ctx, member.id, 'balanceAdjust', ctx.id(), label(p.note, '变动原因'))
  await receipt(ctx, common, p)
  await save(ctx, 'members', member.id, { ...member, balance: after })
  await save(ctx, 'ledger', ctx.id(), { ...common, kind: 'adjust', amount: delta, delta, method: 'balance',
    balanceBefore: before, balanceAfter: after })
  await change(ctx, common, { balance: before }, { balance: after })
  return publicMember({ ...member, balance: after })
}

async function setMembership(ctx, p) {
  ctx.requireAdmin()
  const member = await required(ctx, 'members', p.memberId, '会员')
  const level = await required(ctx, 'levels', p.levelId, '目标等级')
  const expiresOn = date(p.expiresOn, '新到期日')
  ensure(expiresOn >= ctx.today, '新到期日不能早于今天')
  const common = stamp(ctx, member.id, 'membership', ctx.id(), '调整会员等级')
  const after = { levelId: level.id, expiresOn }
  await receipt(ctx, common, p)
  await save(ctx, 'members', member.id, { ...member, ...after })
  await change(ctx, common, { levelId: member.levelId || '', expiresOn: member.expiresOn || '' }, after)
  return publicMember({ ...member, ...after })
}

async function grant(ctx, p) {
  ctx.requireAdmin()
  const member = await required(ctx, 'members', p.memberId, '会员')
  const course = await required(ctx, 'courses', p.courseId, '课程')
  local(ctx, course)
  const coaches = forStore(await ctx.db.list('coaches'), ctx.storeId)
  const id = ctx.id()
  const expiresOn = new Date(Date.parse(ctx.today + 'T00:00:00Z') + (course.validDays - 1) * 86400000).toISOString().slice(0, 10)
  const fields = { memberId: member.id, templateId: course.id, name: course.name, storeId: ctx.storeId,
    coachIds: localCourseCoaches(course, coaches), totalHours: course.totalHours, remainingHours: course.totalHours,
    startsOn: ctx.today, expiresOn, revoked: false, createdAt: ctx.now }
  const common = stamp(ctx, member.id, 'courseGrant', id, '发放个人课程')
  await receipt(ctx, common, p)
  await change(ctx, common, {}, { remainingHours: course.totalHours, expiresOn }, id)
  return save(ctx, 'holdings', id, fields)
}

async function editHolding(ctx, p, revoke) {
  ctx.requireAdmin()
  const item = await required(ctx, 'holdings', p.holdingId, '个人课程')
  local(ctx, item)
  ensure(!item.revoked, '该课程已收回')
  const before = { remainingHours: item.remainingHours, expiresOn: item.expiresOn, revoked: false }
  const after = { ...before }
  if (revoke) {
    after.remainingHours = 0
    after.revoked = true
  } else {
    ensure(p.deltaHours !== undefined || p.expiresOn !== undefined, '请填写变动课时或新到期日')
    if (p.deltaHours !== undefined) {
      after.remainingHours += number(p.deltaHours, -10000, 10000, 0.5, '变动课时')
      ensure(after.remainingHours >= 0, '扣减课时超过余量')
    }
    if (p.expiresOn !== undefined) {
      after.expiresOn = date(p.expiresOn, '到期日')
      ensure(after.expiresOn >= item.startsOn, '到期日早于课程发放日')
    }
    ensure(after.remainingHours !== before.remainingHours || after.expiresOn !== before.expiresOn, '课程权益没有变动')
  }
  const common = stamp(ctx, item.memberId, revoke ? 'courseRevoke' : 'courseAdjust', ctx.id(), label(p.note, '办理原因'))
  await change(ctx, common, before, after, item.id)
  return save(ctx, 'holdings', item.id, { ...item, ...after })
}

async function config(ctx, p) {
  if (p.merchantScope) ctx.requireMerchant()
  const admin = ctx.isAdmin
  const staffFilter = p.merchantScope ? {} : { storeId: ctx.storeId, role: 'desk' }
  const [levels, rules, courses, coachRows, staff] = await Promise.all([
    ctx.db.list('levels'), ctx.db.get('settings', 'global'), ctx.db.list('courses', { storeId: ctx.storeId }),
    ctx.db.list('coaches'), admin ? ctx.db.list('staff', staffFilter) : []
  ])
  const localCoaches = forStore(coachRows, ctx.storeId)
  const visibleStaff = p.merchantScope
    ? staff.filter(s => s.role === 'merchant' || (s.role === 'manager' && s.storeId === ctx.storeId))
    : staff
  return { levels, rules: rules || defaults,
    courses: courses.map(course => ({...course, coachIds: localCourseCoaches(course, localCoaches)})),
    coaches: localCoaches.map(({id, storeId, name, phone, enabled, teachingNumber}) => ({id, storeId, name, enabled: enabled !== false, ...(admin ? {phone: phone || '', ...(teachingNumber ? {teachingNumber} : {})} : {})})),
    staff: visibleStaff.map(({ id, name, role, storeId, enabled }) =>
      ({ id, name, role, storeId: storeId || '', enabled: enabled !== false })), store: ctx.store }
}

async function saveLevel(ctx, p) {
  ctx.requireMerchant()
  if (p.id) await required(ctx, 'levels', p.id, '等级')
  const fields = { name: label(p.name, '等级名称'), advanceDays: number(p.advanceDays, 0, 365, 1, '提前订场天数') }
  for (const key of ['bookingDiscount', 'groupDiscount', 'openDiscount'])
    fields[key] = number(p[key], 0, 100, 1, '成交价百分比')
  return save(ctx, 'levels', p.id || ctx.id(), fields)
}

async function merchantProfile(db) {
  const row = await db.get('settings','merchantProfile')
  return {name:row?.name || 'ACE网球', version:row?.version || 0}
}

async function saveMerchantProfile(ctx, p) {
  ctx.requireMerchant()
  const name = label(p.name,'商户名称')
  const current = await merchantProfile(ctx.db)
  ensure(p.version === current.version,'商户资料已更新，请重新载入后核对')
  return save(ctx,'settings','merchantProfile',{name,version:current.version + 1})
}

async function saveRules(ctx, p) {
  ctx.requireMerchant()
  const advanceDays = number(p.advanceDays, 0, 365, 1, '普通用户提前天数')
  const cancelHours = {}
  for (const type of businessTypes)
    cancelHours[type] = number(p.cancelHours && p.cancelHours[type], 0, 8760, 0.5, '取消提前小时数')
  const rules = await ctx.db.get('settings', 'global')
  return save(ctx, 'settings', 'global', { ...(rules || {}), advanceDays, cancelHours })
}

async function saveCourse(ctx, p) {
  ctx.requireAdmin()
  const previous = p.id ? await required(ctx, 'courses', p.id, '课程') : null
  if (previous) local(ctx, previous)
  const coachIds = Array.isArray(p.coachIds) ? [...new Set(p.coachIds)] : []
  ensure(coachIds.length, '请选择适用教练')
  const rows = await ctx.db.list('coaches')
  const localCoaches = await Promise.all(coachIds.map(id => findCoach(ctx, id, rows)))
  const previousIds = previous ? localCourseCoaches(previous, localCoaches) : []
  ensure(localCoaches.every(coach => coach.enabled !== false || previousIds.includes(coach.id)), '不能新增已停用的适用教练')
  return save(ctx, 'courses', p.id || ctx.id(), { storeId: ctx.storeId, name: label(p.name, '课程名称'),
    coachIds: [...new Set(localCoaches.map(coach => coach.id))],
    totalHours: number(p.totalHours, 0.5, 10000, 0.5, '总课时'), validDays: number(p.validDays, 1, 3650, 1, '有效天数') })
}

async function saveStaff(ctx, p, deskOnly = false) {
  if (deskOnly) ctx.requireAdmin()
  else ctx.requireMerchant()
  const id = label(p.openid, '员工微信 OpenID')
  ensure(!/[\/\s]/.test(id), '员工 OpenID 含无效字符')
  const role = deskOnly && p.role === undefined ? 'desk' : p.role
  const previous = await ctx.db.get('staff', id)
  if (deskOnly) {
    ensure(role === 'desk' && (!previous || (previous.role === 'desk' && previous.storeId === ctx.storeId)),
      '仅可管理本店前台账号')
  } else {
    ensure(role === 'merchant' || role === 'manager', '管理授权仅支持商户管理员和门店管理员')
    if (role === 'manager') ensure(p.storeId === ctx.storeId, '请选择有效的所属门店')
  }
  ensure(!(id === ctx.actor.id && (p.enabled === false || role !== ctx.actor.role)), '不能停用或修改自己的管理角色')
  return save(ctx, 'staff', id, { ...previous, name: label(p.name, '姓名'), role,
    storeId: role === 'merchant' ? '' : ctx.storeId, enabled: p.enabled !== false })
}

async function coachMedia(ctx, coachId) {
  const stored = await ctx.db.get('settings', recordKey(ctx.storeId, 'coachProfile', coachId))
  if (stored) return {photo: stored.photo, blocks: stored.blocks, version: stored.version}
  // Older introductions were saved together in the store's homepage configuration.
  const team = await ctx.db.get('settings', recordKey(ctx.storeId, 'team'))
  const previous = team?.value.find(item => item.coachId === coachId)
  return {photo: previous?.photo || '', blocks: previous?.blocks || [], version: 0}
}

async function coachProfile(ctx, p) {
  ctx.requireAdmin()
  if (!p.id) return {photo: '', blocks: [], version: 0}
  const coach = await findCoach(ctx, p.id)
  return {id: coach.id, name: coach.name, phone: coach.phone || '', ...await coachMedia(ctx, coach.id)}
}

async function saveCoach(ctx, p) {
  ctx.requireAdmin()
  ensure((p.storeId === undefined || p.storeId === ctx.storeId) &&
    (p.storeIds === undefined || (Array.isArray(p.storeIds) && p.storeIds.length === 1 && p.storeIds[0] === ctx.storeId)),
    '教练档案仅属于当前门店，请在其他门店单独添加')
  const name = label(p.name, '姓名')
  const phone = mobile(p.phone)
  const rows = await ctx.db.list('coaches')
  const coach = p.id ? await findCoach(ctx, p.id, rows) : {id: ctx.id(), storeId: ctx.storeId, enabled: true}
  ensure(!forStore(rows, ctx.storeId).some(other => other.id !== coach.id && other.phone === phone), '本店已添加该手机号的教练')
  checkTeachingIdentity(rows, coach, coach.memberId, phone)
  const media = p.id ? await coachMedia(ctx, coach.id) : {photo: '', blocks: [], version: 0}
  if (p.version !== undefined || p.photo !== undefined || p.blocks !== undefined) {
    ensure(p.version === media.version, '教练档案已更新，请重新打开教练设置后核对')
  }
  const photo = image(ctx, p.photo === undefined ? media.photo : p.photo)
  ensure(photo, '请选择照片')
  const intro = p.blocks === undefined ? media.blocks : p.blocks
  ensure(Array.isArray(intro) && intro.length, '请至少添加一段介绍')
  const blocks = contentBlocks(ctx, intro)
  await ctx.db.put('settings', recordKey(ctx.storeId, 'coachProfile', coach.id), {
    storeId: ctx.storeId, coachId: coach.id, photo, blocks, version: media.version + 1
  })
  return writeCoach(ctx, rows, {...coach, name, phone})
}

function checkTeachingIdentity(rows, coach, memberId, phone) {
  if (!memberId) return
  for (const other of rows.flatMap(profiles)) {
    if (other.id === coach.id && other.storeId === coach.storeId) continue
    if (other.memberId === memberId) {
      ensure(other.storeId !== coach.storeId, '此会员已关联本店其他教练')
      ensure(other.phone === phone, '该会员的跨店教练档案须使用同一手机号')
    }
    if (other.memberId && other.phone === phone) {
      ensure(other.memberId === memberId, '该手机号已有其他教学账号，请先核对授权')
    }
  }
}

async function bindCoach(ctx, p) {
  ctx.requireAdmin()
  const rows = await ctx.db.list('coaches')
  const coach = await findCoach(ctx, p.id, rows)
  let memberId = '', teachingNumber = ''
  if (p.remove !== true) {
    const phone = mobile(coach.phone)
    const number = label(p.number, '注册会员编号')
    const members = await ctx.db.list('members', {number})
    ensure(members.length === 1 && members[0].openid, '未找到此编号的微信注册会员')
    memberId = members[0].id
    teachingNumber = members[0].number
    checkTeachingIdentity(rows, coach, memberId, phone)
  }
  await writeCoach(ctx, rows, {...coach, memberId, teachingNumber})
  return {id:coach.id, teachingNumber}
}

async function setCoachEnabled(ctx, p, enabled) {
  ctx.requireAdmin()
  const rows = await ctx.db.list('coaches')
  const coach = await findCoach(ctx, p.id, rows)
  return writeCoach(ctx, rows, {...coach, enabled})
}

async function writeCoach(ctx, rows, coach) {
  const shared = coach.legacyId && rows.find(row => row.id === coach.legacyId && !row.storeId)
  if (shared) {
    for (const other of profiles(shared)) {
      if (other.id !== coach.id) await ctx.db.put('coaches', other.id, other)
    }
  }
  return save(ctx, 'coaches', coach.id, coach)
}

async function saveStore(ctx, p) {
  ctx.requireMerchant()
  const prev = p.id ? await required(ctx, 'stores', p.id, '门店') : null
  ensure(p.navigationPoint === undefined && (!prev || p.address === undefined || p.address === prev.address),
    '请在「首页运营 → 到店指南」维护门店地址和导航位置')
  const store = { enabled: true, ...prev, name: label(p.name, '门店名称') }
  // Older create forms still supply the initial address.
  if (!prev && p.address !== undefined) store.address = requireStoreAddress(p.address)
  return save(ctx, 'stores', p.id || ctx.id(), store)
}

async function setStoreEnabled(ctx, enabled) {
  ctx.requireMerchant()
  return save(ctx, 'stores', ctx.storeId, { ...ctx.store, enabled })
}

async function audit(ctx, p) {
  ctx.requireMerchant()
  const filters = p.day ? {day: date(p.day, '查询日期')} : {}
  const rows = await ctx.db.list('audit', filters)
  rows.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
  const matches = row => (!p.targetStoreId || row.storeId === p.targetStoreId) &&
    (!p.merchantOnly || row.scope === 'merchant')
  const start = p.afterId ? rows.findIndex(row => row.id === p.afterId) + 1 : 0
  if (p.afterId) {
    ensure(start > 0 && matches(await auditRecord(ctx.db, rows[start - 1])), '日志位置已变化，请重新查询')
  }
  const page = []
  for (let i = start; i < rows.length && page.length < 50; i++) {
    const record = await auditRecord(ctx.db, rows[i])
    if (matches(record)) page.push(record)
  }
  return page
}

const actions = {
  'management.audit': (ctx, p) => {
    if (p.allStores === true) return audit(ctx, p)
    ctx.requireMerchant()
    throw new Error('请前往商户管理查看操作日志')
  },
  'management.merchantAudit': audit,
  'management.members': members, 'management.memberDetail': memberDetail, 'management.config': config,
  'management.adjustBalance': adjustBalance, 'management.setMembership': setMembership,
  'management.grant': grant, 'management.adjustHolding': (ctx, p) => editHolding(ctx, p, false),
  'management.revoke': (ctx, p) => editHolding(ctx, p, true), 'management.saveLevel': saveLevel,
  'management.saveMerchantProfile': saveMerchantProfile,
  'management.saveRules': saveRules, 'management.saveCourse': saveCourse, 'management.saveAdmin': saveStaff,
  // The cross-version grant form explicitly requests merchant authorization.
  // Older store forms may still use this action to manage their front desk.
  'management.saveStaff': (ctx, p) => saveStaff(ctx, p,
    p.merchantScope !== true && (ctx.actor.role !== 'merchant' || p.storeOnly === true)),
  'management.saveDesk': (ctx, p) => saveStaff(ctx, p, true),
  'management.bindCoach': bindCoach, 'management.coachProfile': coachProfile, 'management.saveCoach': saveCoach, 'management.saveStore': saveStore,
  'management.enableCoach': (ctx, p) => setCoachEnabled(ctx, p, true),
  'management.disableCoach': (ctx, p) => setCoachEnabled(ctx, p, false),
  'management.enableStore': ctx => setStoreEnabled(ctx, true),
  'management.disableStore': ctx => setStoreEnabled(ctx, false)
}

module.exports = { merchantProfile, coachMedia, actions, writes: Object.keys(actions).filter(key => !['management.members', 'management.memberDetail', 'management.config', 'management.coachProfile', 'management.audit', 'management.merchantAudit'].includes(key)) }
