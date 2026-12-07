'use strict'

const { createHash } = require('crypto')
const {paymentMethod, isOfflineEntry} = require('./payment-methods')
const {findCoach, samePersonProfiles} = require('./coaches')

const MINUTE = 60000
const DAY = 24 * 60 * MINUTE
const orderTypes = ['booking', 'group', 'open', 'event']
const titles = { booking: '场地预订', group: '团课', open: '畅打', event: '赛事', trial: '体验课', lesson: '正式私教课' }
const defaultRules = { advanceDays: 7, cancelHours: { booking: 2, group: 2, open: 2, event: 24 } }

function check(condition, message) {
  if (!condition) throw new Error(message)
}
function label(value, max = 80) {
  check(typeof value === 'string' && value.trim() && value.trim().length <= max, '请填写有效的名称或说明')
  return value.trim()
}
function integer(value, max, name) {
  check(Number.isSafeInteger(value) && value >= 0 && value <= max, name + '须为有效的非负整数')
  return value
}
function money(value) {
  return integer(value, 10000000000, '金额（分）')
}
function midnight(date) {
  check(typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date), '日期格式应为年-月-日')
  const stamp = Date.parse(date + 'T00:00:00+08:00')
  check(Number.isFinite(stamp) && new Date(stamp + 8 * 60 * MINUTE).toISOString().slice(0,10) === date, '日期无效')
  return stamp
}
function minutes(value) {
  check(typeof value === 'string' && /^(?:[01]\d|2[0-3]):(?:00|30)$|^24:00$/.test(value), '时间须为整点或半点')
  return Number(value.slice(0,2)) * 60 + Number(value.slice(3))
}
function time(value) {
  return String(Math.floor(value / 60)).padStart(2, '0') + ':' + String(value % 60).padStart(2, '0')
}
function starts(start, end) {
  const a = minutes(start)
  const b = minutes(end)
  check(a < b, '结束时间须晚于开始时间')
  return Array.from({length:(b-a)/30}, (_, index) => time(a + 30 * index))
}
function appointment(date, start) {
  return midnight(date) + minutes(start) * MINUTE
}
function key(...parts) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,32)
}
function owned(record, ctx, description) {
  check(record && record.storeId === ctx.storeId, description + '不存在或无本店权限')
  return record
}
async function courtFor(ctx, id) {
  check(typeof id === 'string' && id, '请选择场地')
  return owned(await ctx.db.get('courts', id), ctx, '场地')
}
async function config(ctx) {
  const courts = await ctx.db.list('courts', {storeId:ctx.storeId})
  const prices = await ctx.db.list('prices', {storeId:ctx.storeId})
  const settings = await ctx.db.get('settings','global') || defaultRules
  return { courts:courts.sort((a,b) => a.number.localeCompare(b.number)), prices, settings }
}
async function saveCourt(ctx,p) {
  ctx.requireAdmin()
  if (p.id) await courtFor(ctx,p.id)
  const name = label(p.name)
  const number = label(p.number,32)
  starts(p.open,p.close)
  const courts = await ctx.db.list('courts',{storeId:ctx.storeId,number})
  check(!courts.some(c => c.id !== p.id),'本店已有相同编号的场地')
  const court = {id:p.id || ctx.id(),storeId:ctx.storeId,name,number,open:p.open,close:p.close}
  await ctx.db.put('courts',court.id,court)
  return court
}
async function savePrice(ctx,p) {
  ctx.requireAdmin()
  if (p.id) owned(await ctx.db.get('prices',p.id),ctx,'价格规则')
  if (p.courtId) await courtFor(ctx,p.courtId)
  if (p.date) midnight(p.date)
  const weekday = p.date || p.weekday === undefined ? -1 : p.weekday
  check(Number.isInteger(weekday) && weekday >= -1 && weekday <= 6,'星期无效')
  starts(p.start,p.end)
  const price = {id:p.id || ctx.id(),storeId:ctx.storeId,courtId:p.courtId || '',date:p.date || '',weekday,start:p.start,end:p.end,price:money(p.price)}
  const existing = await ctx.db.list('prices',{storeId:ctx.storeId})
  check(!existing.some(r => r.id !== price.id && (r.courtId || '') === price.courtId && (r.date || '') === price.date &&
    (r.weekday ?? -1) === weekday && r.start < price.end && r.end > price.start),'同一优先级的价格时段重叠，请修改已有价格')
  await ctx.db.put('prices',price.id,price)
  return price
}
async function removePrice(ctx,p) {
  ctx.requireAdmin()
  owned(await ctx.db.get('prices',p.id),ctx,'价格规则')
  await ctx.db.remove('prices',p.id)
  return {id:p.id}
}
function pricesFor(prices,courtId,date) {
  const weekday = new Date(midnight(date) + 8 * 60 * MINUTE).getUTCDay()
  const rank = r => (r.date ? 4 : 0) + (r.courtId ? 2 : 0) + (r.weekday >= 0 ? 1 : 0)
  const selected = prices.filter(r => (!r.date || r.date === date) && (!r.courtId || r.courtId === courtId) &&
    (r.date || r.weekday == null || r.weekday === -1 || r.weekday === weekday)).sort((a,b) => rank(b) - rank(a))
  return start => {
    const row = selected.find(r => start >= r.start && start < r.end)
    return row ? row.price : null
  }
}
async function memberTerms(ctx,memberId,business) {
  const rules = await ctx.db.get('settings','global') || defaultRules
  let member = null, level = null
  if (memberId) {
    member = await ctx.db.get('members',memberId)
    check(member,'未找到会员账户')
    if (member.levelId && member.expiresOn >= ctx.today) level = await ctx.db.get('levels',member.levelId)
  }
  const field = {booking:'bookingDiscount',group:'groupDiscount',open:'openDiscount'}[business]
  return {member,levelId:level ? level.id : '',discount:level && field ? level[field] ?? 100 : 100,
    advanceDays:level ? level.advanceDays : rules.advanceDays}
}
async function resourceDay(ctx,resource,resourceId,date) {
  const id = key(resource,resourceId,date)
  const day = await ctx.db.get('resourceDays',id) || {id,resource,resourceId,date,slots:{},blocks:{}}
  for (const [slot,entry] of Object.entries(day.slots)) {
    if (entry.status === 'held' && entry.expiresAt <= ctx.now) delete day.slots[slot]
  }
  return day
}
async function writeDay(ctx,day) {
  await ctx.db.put('resourceDays',day.id,day)
}
function windowForCourt(court,p) {
  const slots = starts(p.start,p.end)
  check(p.start >= court.open && p.end <= court.close, '所选时段超出场地开放时间')
  return slots
}
function assertFree(day,slots,resource) {
  for (const slot of slots) {
    check(!day.blocks[slot],'所选场地时段已停用')
    check(!day.slots[slot],resource + '时段冲突')
  }
}
async function coachDays(ctx, coachId, date) {
  const rows = await ctx.db.list('coaches')
  const coach = await findCoach(ctx, coachId, rows)
  // Store each new reservation under the local profile. Matching by phone on
  // read keeps existing reservations visible after a phone is added or corrected.
  const currentId = key('storeCoach', coach.storeId, coach.id)
  const sources = new Map()
  function include(id, storeId) {
    if (!sources.has(id)) sources.set(id, new Set())
    sources.get(id).add(storeId)
  }
  for (const other of samePersonProfiles(rows, coach)) {
    include(key('storeCoach', other.storeId, other.id), other.storeId)
    if (other.legacyId) include(other.legacyId, other.storeId)
  }
  const days = await Promise.all([...sources.keys()].map(id => resourceDay(ctx, 'coach', id, date)))
  const entries = days.flatMap(day => Object.values(day.slots).filter(entry => sources.get(day.resourceId).has(entry.storeId)))
  return {coach, current: days.find(day => day.resourceId === currentId), entries}
}
async function reserveSchedule(ctx,p) {
  check(p.id && titles[p.kind], '排期信息无效')
  const court = await courtFor(ctx,p.courtId)
  const slots = windowForCourt(court,p)
  check(appointment(p.date,p.start) > ctx.now,'不能预订已开始的时段')
  const courtDay = await resourceDay(ctx,'court',court.id,p.date)
  const days = [courtDay]
  assertFree(courtDay,slots,'场地')
  let coachResourceId = ''
  if (p.coachId) {
    const {coach, current, entries} = await coachDays(ctx, p.coachId, p.date)
    check(coach.enabled !== false, '该教练已停用，请选择其他教练')
    check(!entries.some(entry => entry.start < p.end && entry.end > p.start), '教练时段冲突')
    coachResourceId = current.resourceId
    days.push(current)
  }
  const entry = {refId:p.id,kind:p.kind,title:p.title || titles[p.kind],storeId:ctx.storeId,start:p.start,end:p.end}
  if (p.status === 'pending') Object.assign(entry,{status:'held',expiresAt:p.expiresAt})
  for (const day of days) {
    for (const slot of slots) day.slots[slot] = entry
    await writeDay(ctx,day)
  }
  return coachResourceId
}
async function heldCourt(ctx,order) {
  const day = await resourceDay(ctx,'court',order.courtId,order.date)
  const slots = starts(order.start,order.end)
  if (!slots.every(slot => day.slots[slot]?.refId === order.id && day.slots[slot].status === 'held')) return null
  return {day,slots}
}
async function confirmHeldCourt(ctx,order) {
  const held = await heldCourt(ctx,order)
  check(held,'场地锁定已结束')
  for (const slot of held.slots) {
    delete held.day.slots[slot].status
    delete held.day.slots[slot].expiresAt
  }
  await writeDay(ctx,held.day)
}
async function releaseSchedule(ctx,p) {
  const slots = starts(p.start,p.end)
  const resources = [['court',p.courtId]]
  if (p.coachId) resources.push(['coach',p.coachResourceId || p.coachId])
  for (const [type,id] of resources) {
    const day = await resourceDay(ctx,type,id,p.date)
    for (const slot of slots) {
      const entry = day.slots[slot]
      if (entry && entry.refId === p.id && entry.storeId === ctx.storeId) delete day.slots[slot]
    }
    await writeDay(ctx,day)
  }
}
function scheduleForDisplay(entry) {
  return entry && entry.kind === 'trial' ? {...entry,title:titles.trial} : entry
}
async function coachCalendar(ctx,coachId,date) {
  midnight(date)
  const {entries} = await coachDays(ctx, coachId, date)
  const unique = new Map()
  for (const entry of entries) {
    const visible = ctx.actor.role === 'merchant' || entry.storeId === ctx.storeId
    unique.set(entry.refId,visible ? scheduleForDisplay(entry) : {start:entry.start,end:entry.end})
  }
  return [...unique.values()].sort((a,b) => a.start.localeCompare(b.start))
}
async function calendar(ctx,{date}) {
  midnight(date)
  const {courts,prices} = await config(ctx)
  const result = []
  for (const court of courts) {
    const day = await resourceDay(ctx,'court',court.id,date)
    const price = pricesFor(prices,court.id,date)
    // Preserve existing appointments in the calendar if opening hours were subsequently shortened.
    const occupied = [...Object.keys(day.slots), ...Object.keys(day.blocks)].sort()
    const opening = occupied.length && occupied[0] < court.open ? occupied[0] : court.open
    const closing = occupied.length ? time(Math.max(minutes(court.close),minutes(occupied[occupied.length-1])+30)) : court.close
    const slots = starts(opening,closing).map(start => {
      const entry = scheduleForDisplay(day.slots[start]), blockId = day.blocks[start]
      let status = ctx.store.enabled === false ? 'blocked' : 'free'
      if (entry) status = entry.status === 'held' ? 'held' : 'occupied'
      if (blockId || start < court.open || start >= court.close) status = 'blocked'
      return {...(entry || {}),start,end:time(minutes(start)+30),status,price:price(start),...(blockId ? {blockId} : {})}
    })
    result.push({...court,slots})
  }
  return {date,courts:result}
}
async function block(ctx,p) {
  ctx.requireAdmin()
  const court = await courtFor(ctx,p.courtId)
  midnight(p.date)
  const slots = windowForCourt(court,p)
  const reason = label(p.reason,300)
  const day = await resourceDay(ctx,'court',court.id,p.date)
  check(slots.every(slot => !day.blocks[slot]),'所选时段已有停场，请核对后再操作')
  const id = ctx.id(), affected = new Map()
  for (const slot of slots) {
    day.blocks[slot] = id
    const entry = scheduleForDisplay(day.slots[slot])
    if (entry) affected.set(entry.refId,{id:entry.refId,kind:entry.kind,title:entry.title,start:entry.start,end:entry.end})
  }
  const closure = {id,storeId:ctx.storeId,courtId:court.id,date:p.date,start:p.start,end:p.end,reason,status:'blocked',
    actorId:ctx.actor.id,createdAt:ctx.now,affected:[...affected.values()]}
  await writeDay(ctx,day)
  await ctx.db.put('closures',id,closure)
  return closure
}
async function unblock(ctx,p) {
  ctx.requireAdmin()
  const closure = owned(await ctx.db.get('closures',p.id),ctx,'停场记录')
  if (closure.status === 'released') return closure
  const day = await resourceDay(ctx,'court',closure.courtId,closure.date)
  for (const slot of starts(closure.start,closure.end)) {
    if (day.blocks[slot] === closure.id) delete day.blocks[slot]
  }
  await writeDay(ctx,day)
  closure.status = 'released'
  closure.releasedBy = ctx.actor.id
  closure.releasedAt = ctx.now
  await ctx.db.put('closures',closure.id,closure)
  return closure
}
async function closures(ctx,p) {
  midnight(p.date)
  const filters = {storeId:ctx.storeId,date:p.date}
  if (p.courtId) filters.courtId = (await courtFor(ctx,p.courtId)).id
  const rows = await ctx.db.list('closures',filters)
  return rows.sort((a,b) => b.createdAt - a.createdAt).map(row => ({...row,affected:(row.affected || []).map(scheduleForDisplay)}))
}
async function cutoff(ctx,business,date,start) {
  const rules = await ctx.db.get('settings','global') || defaultRules
  const hours = rules.cancelHours[business] ?? 0
  return appointment(date,start) - hours * 60 * MINUTE
}
async function quote(ctx,p) {
  const court = await courtFor(ctx,p.courtId)
  const slots = windowForCourt(court,p)
  const terms = await memberTerms(ctx,p.memberId,'booking')
  check(appointment(p.date,p.start) > ctx.now,'不能预订已开始的时段')
  check(midnight(p.date) - midnight(ctx.today) <= terms.advanceDays * DAY,'超出当前权益的提前预订天数')
  const day = await resourceDay(ctx,'court',court.id,p.date)
  assertFree(day,slots,'场地')
  const priceFor = pricesFor(await ctx.db.list('prices',{storeId:ctx.storeId}),court.id,p.date)
  const segments = slots.map(start => {
    const price = priceFor(start)
    check(price !== null,start + ' 尚未设置价格')
    return {start,end:time(minutes(start)+30),price}
  })
  const original = segments.reduce((sum,slot) => sum+slot.price,0)
  const due = Math.round(original * terms.discount / 100)
  return {segments,original,due,discount:terms.discount,levelId:terms.levelId,advanceDays:terms.advanceDays,
    cancelAt:await cutoff(ctx,'booking',p.date,p.start),courtName:court.name}
}
async function ledger(ctx,order,kind,amount,note,extra={}) {
  const id = key(kind,order.id)
  await ctx.db.put('ledger',id,{id,storeId:ctx.storeId,day:ctx.today,createdAt:ctx.now,actorId:ctx.actor.id,
    actorName:ctx.actor.name,memberId:order.memberId,refId:order.id,business:order.business,kind,amount,method:paymentMethod(order.method),note,...extra})
}
async function changeBalance(ctx,order,delta,kind,note) {
  const member = await ctx.db.get('members',order.memberId)
  check(member,'未找到关联会员账户')
  const before = money(member.balance ?? 0)
  const after = before + delta
  check(after >= 0,'会员余额不足，请使用其他方式全额付款')
  member.balance = money(after)
  await ctx.db.put('members',member.id,member)
  await ledger(ctx,order,kind,Math.abs(delta),note,{delta,balanceBefore:before,balanceAfter:after})
}
async function createPaidOrder(ctx,p) {
  check(orderTypes.includes(p.business),'订单类型无效')
  const method = paymentMethod(p.method)
  check(method === 'offline' || method === 'balance','请选择收款方式')
  const due = money(p.due)
  if (method === 'offline') {
    check(p.received === due, '请按应收金额全额收款后再确认订单')
  }
  const member = p.memberId ? await ctx.db.get('members',p.memberId) : null
  if (p.memberId) check(member,'未找到会员账户')
  if (method === 'balance') check(member,'余额支付须关联注册用户')
  const guestName = member ? '' : label(p.guestName,60)
  const guestPhone = member || !p.guestPhone ? '' : label(p.guestPhone,32)
  const order = {
    id:ctx.id(),storeId:ctx.storeId,business:p.business,activityId:p.activityId || '',courtId:p.courtId,
    date:p.date,start:p.start,end:p.end,title:p.title || titles[p.business],memberId:member ? member.id : '',
    customerName:member ? member.name : guestName,guestName,guestPhone,
    original:money(p.original),discount:p.discount,due,received:due,method,
    cancelAt:p.cancelAt ?? await cutoff(ctx,p.business,p.date,p.start),status:'confirmed',refundStatus:'none',
    createdAt:ctx.now,actorId:ctx.actor.id,actorName:ctx.actor.name
  }
  for (const field of ['levelId','advanceDays','segments','courtName']) {
    if (p[field] !== undefined) order[field] = p[field]
  }
  if (order.method === 'balance') await changeBalance(ctx,order,-due,'balance','订单余额消费')
  else await ledger(ctx,order,'offline',due,'前台收款')
  await ctx.db.put('orders',order.id,order)
  return order
}
async function create(ctx,p) {
  const {courtId,date,start,end,memberId,guestName,guestPhone,method,received} = p
  const offer = await quote(ctx,{courtId,date,start,end,memberId})
  if (p.expectedDue != null) check(offer.due === p.expectedDue,'报价已变化，请重新核对')
  const order = await createPaidOrder(ctx,{...offer,courtId,date,start,end,memberId,guestName,guestPhone,method,received,
    business:'booking',title:offer.courtName + '订场'})
  await reserveSchedule(ctx,{...order,kind:'booking'})
  return order
}
async function cancelPaidOrder(ctx,source,reason) {
  const order = owned(await ctx.db.get('orders',source.id),ctx,'订单')
  if (order.status === 'cancelled') return order
  check(['confirmed','pending'].includes(order.status),'订单状态不能取消')
  const unpaid = order.status === 'pending'
  order.cancelReason = label(reason,300)
  order.cancelledBy = ctx.actor.id
  order.cancelledAt = ctx.now
  order.status = 'cancelled'
  if (order.business === 'booking') await releaseSchedule(ctx,order)
  if (unpaid) {
    order.refundStatus = 'none'
  } else if (order.method === 'balance') {
    await changeBalance(ctx,order,order.received,'refund','取消订单退回余额')
    order.refundStatus = 'refunded'
    order.refundedAt = ctx.now
  } else {
    order.refundStatus = order.received ? 'pending' : 'refunded'
    if (!order.received) order.refundedAt = ctx.now
  }
  await ctx.db.put('orders',order.id,order)
  return order
}
async function cancel(ctx,p) {
  const order = owned(await ctx.db.get('orders',p.id),ctx,'订单')
  check(['store','customer'].includes(p.by), '请选择门店主动取消或顾客申请取消')
  if (order.status === 'confirmed' && p.by === 'customer') check(ctx.now < order.cancelAt,'已到顾客取消截止时间')
  return cancelPaidOrder(ctx,order,p.reason || (p.by === 'customer' ? '顾客申请取消' : ''))
}
async function refund(ctx,p) {
  const order = owned(await ctx.db.get('orders',p.id),ctx,'订单')
  check(order.status === 'cancelled','须先取消订单')
  if (order.refundStatus === 'refunded') return order
  check(order.refundStatus === 'pending' && paymentMethod(order.method) === 'offline','没有待登记的线下退款')
  await ledger(ctx,order,'refund',order.received,'门店已实际退款')
  order.refundStatus = 'refunded'
  order.refundedAt = ctx.now
  order.refundedBy = ctx.actor.id
  await ctx.db.put('orders',order.id,order)
  return order
}
async function orders(ctx,p) {
  const filters = {storeId:ctx.storeId}
  for (const field of ['date','business','status','courtId','activityId','memberId']) if (p[field]) filters[field] = p[field]
  const list = await ctx.db.list('orders',filters)
  const keyword = String(p.keyword || '').trim()
  return list.filter(o => !keyword || [o.id,o.customerName,o.guestPhone,o.title,o.date].some(v => String(v || '').includes(keyword)))
    .sort((a,b) => b.createdAt - a.createdAt || a.start.localeCompare(b.start))
}
async function report(ctx,p) {
  // A receipt, a balance redemption and a manual credit are distinct accounting events.
  ctx.requireAdmin()
  midnight(p.date)
  const filters = {day:p.date}
  if (p.allStores || p.merchantScope) ctx.requireMerchant()
  if (!p.allStores) filters.storeId = ctx.storeId
  if (p.method && p.method !== 'offline') filters.method = p.method
  if (p.business) filters.business = p.business
  const rows = await ctx.db.list('ledger',filters)
  const entries = p.method === 'offline' ? rows.filter(isOfflineEntry) : rows
  const totals = {wechat:0,offline:0,balance:0,refund:0,adjust:0}
  for (const e of entries) if (Object.prototype.hasOwnProperty.call(totals,e.kind)) totals[e.kind] += e.amount
  return {totals,entries:entries.sort((a,b) => b.createdAt-a.createdAt)}
}
async function trace(ctx,p) {
  ctx.requireAdmin()
  const refId = label(p.refId,128)
  const storeId = p.storeId || ctx.storeId
  if (storeId !== ctx.storeId || p.merchantScope) ctx.requireMerchant()
  const matches = (row,business) => row && row.storeId === storeId && (!p.business || p.business === business)
  const order = await ctx.db.get('orders',refId)
  if (matches(order,order && order.business)) return {type:'order',record:order}
  const where = {storeId,refId}
  if (p.business) where.business = p.business
  const changes = await ctx.db.list('changes',where)
  if (changes.length) return {type:'change',record:changes[0]}
  const trial = await ctx.db.get('trials',refId)
  if (matches(trial,'trial')) return {type:'trial',record:{...trial,title:titles.trial}}
  throw new Error('未找到本店对应的原始记录')
}
const actions = {
  'booking.config':config, 'booking.saveCourt':saveCourt, 'booking.savePrice':savePrice, 'booking.removePrice':removePrice,
  'booking.calendar':calendar, 'booking.closures':closures, 'booking.block':block, 'booking.unblock':unblock,
  'booking.quote':quote, 'booking.create':create, 'booking.orders':orders, 'booking.cancel':cancel,
  'booking.refund':refund, 'booking.report':report, 'booking.trace':trace
}
const writes = ['booking.saveCourt','booking.savePrice','booking.removePrice','booking.block','booking.unblock','booking.create','booking.cancel','booking.refund']
module.exports = {actions,writes,titles,calendar,report,reserveSchedule,releaseSchedule,coachCalendar,memberTerms,createPaidOrder,cancelPaidOrder,cutoff,quote,heldCourt,confirmHeldCourt,ledger,changeBalance}
