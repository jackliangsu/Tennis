'use strict'

const booking = require('./booking')
const {paymentMethod} = require('./payment-methods')
const {forStore, matchesId, findCoach} = require('./coaches')

const labels = { group: '团课', open: '畅打', event: '赛事' }
const stepSize = 4

function demand(condition, message) {
  if (!condition) throw new Error(message)
}

function required(value, label, max = 80) {
  demand(typeof value === 'string' && value.trim() && value.trim().length <= max, '请填写有效的' + label)
  return value.trim()
}

function optional(value, label, max) {
  return value == null || value === '' ? '' : required(value, label, max)
}

function natural(value, label, min = 0, max = 99999999) {
  demand(Number.isSafeInteger(value) && value >= min && value <= max, label + '超出有效范围')
  return value
}

function day(value) {
  demand(typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value), '请选择有效日期')
  const date = new Date(value + 'T00:00:00Z')
  demand(!isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value, '请选择有效日期')
  return value
}

function clock(value) {
  demand(typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value), '请选择有效时间')
  return value
}

function instant(date, time) {
  return Date.parse(day(date) + 'T' + clock(time) + ':00+08:00')
}

async function local(ctx, collection, id, label) {
  const row = await ctx.db.get(collection, required(id, label))
  demand(row && row.storeId === ctx.storeId, label + '不存在或不在本店')
  return row
}

async function options(ctx) {
  const courts = await ctx.db.list('courts', {storeId: ctx.storeId})
  const coaches = forStore(await ctx.db.list('coaches'), ctx.storeId)
  const choice = ({id, name}) => ({id, name})
  return {courts: courts.map(choice), coaches: coaches.filter(coach => coach.enabled !== false).map(choice),
    filterCoaches: coaches.map(({id,name,enabled}) => ({id,name:enabled === false ? name + '（已停用）' : name})),
    storeEnabled: ctx.store.enabled !== false}
}

async function create(ctx, p) {
  ctx.requireAdmin()
  demand(Object.hasOwnProperty.call(labels, p.kind), '请选择活动类型')
  const date = day(p.date)
  const startAt = instant(date, p.start)
  demand(startAt > ctx.now, '活动开始时间须晚于当前时间')
  const cutoffDate = day(p.cutoffDate || date)
  const cutoffTime = clock(p.cutoffTime || p.start)
  const cutoffAt = instant(cutoffDate, cutoffTime)
  demand(cutoffAt <= startAt && cutoffAt > ctx.now, '报名截止须晚于当前时间且不晚于活动开始')
  const capacity = natural(p.capacity, '人数上限', 1, 10000)
  const minPeople = natural(p.minPeople || 0, '最低人数', 0, capacity)
  demand(p.kind !== 'event' || !minPeople, '赛事无需最低人数')
  const court = await local(ctx, 'courts', p.courtId, '场地')
  const coach = p.kind === 'group' ? await findCoach(ctx, p.coachId) : null
  const activity = {
    id: ctx.id(), storeId: ctx.storeId, kind: p.kind, title: required(p.title, '场次名称'),
    courtId: court.id, courtName: court.name, coachId: coach ? coach.id : '', coachName: coach ? coach.name : '',
    date, start: p.start, end: p.end, cutoffDate, cutoffTime, cutoffAt, capacity, minPeople,
    fee: natural(p.fee, '报名费'), status: 'open', proceed: false,
    revision: 0, createdAt: ctx.now, actorId: ctx.actor.id, actorName: ctx.actor.name
  }
  activity.coachResourceId = await booking.reserveSchedule(ctx, activity)
  await ctx.db.put('activities', activity.id, activity)
  return activity
}

function liveOrder(order, now) {
  return order.status === 'confirmed' || (order.status === 'pending' && (order.expiresAt == null || order.expiresAt > now))
}

function summarize(activity, orders, ctx) {
  const confirmed = orders.filter(o => o.status === 'confirmed')
  const pending = orders.filter(o => o.status === 'pending' && liveOrder(o,ctx.now))
  const open = activity.status === 'open' && activity.cutoffAt > ctx.now
  const signupPaused = open && ctx.store.enabled === false
  return {...activity, confirmedCount: confirmed.length, pendingCount: pending.length,
    available: Math.max(0, activity.capacity - confirmed.length - pending.length), accepting: open && !signupPaused, signupPaused,
    needsDecision: activity.status === 'open' && !activity.proceed && !open && !pending.length && confirmed.length < activity.minPeople}
}

async function list(ctx, p) {
  const date = day(p.date || ctx.today)
  const activities = await ctx.db.list('activities', {storeId: ctx.storeId, date})
  const orders = await ctx.db.list('orders', {storeId: ctx.storeId, date})
  return activities.map(a => summarize(a, orders.filter(o => o.activityId === a.id), ctx))
    .sort((a,b) => a.start.localeCompare(b.start))
}

async function ordersFor(ctx, activityId) {
  return ctx.db.list('orders', {storeId: ctx.storeId, activityId})
}

async function roster(ctx, p) {
  const row = await local(ctx, 'activities', p.id, '场次')
  const orders = await ordersFor(ctx, row.id)
  return {activity: summarize(row, orders, ctx), orders: orders.sort((a,b) => a.createdAt - b.createdAt)}
}

async function enrollmentPrice(ctx,activity,memberId) {
  const terms = await booking.memberTerms(ctx, memberId, activity.kind)
  const discount = activity.kind === 'event' ? 100 : terms.discount
  const due = Math.round(activity.fee * discount / 100)
  const cancelAt = await booking.cutoff(ctx, activity.kind, activity.date, activity.start)
  return {original: activity.fee, discount, due, cancelAt, levelId:terms.levelId}
}

async function enrollment(ctx, p, persist) {
  const activity = await local(ctx, 'activities', p.id, '场次')
  const orders = await ordersFor(ctx, activity.id)
  const summary = summarize(activity, orders, ctx)
  demand(summary.accepting, '本场报名已关闭')
  demand(summary.available > 0, '本场名额已满')
  const memberId = optional(p.memberId, '会员', 128)
  const guestName = memberId ? '' : required(p.guestName, '散客称呼')
  const guestPhone = memberId ? '' : optional(p.guestPhone, '手机号', 30)
  demand(!memberId || !orders.some(o => o.memberId === memberId && liveOrder(o,ctx.now)), '该用户已报名')
  const offer = await enrollmentPrice(ctx,activity,memberId)
  const {due,discount,cancelAt,levelId} = offer
  if (!persist) return offer
  demand(p.expectedDue === due, '报名费或会员权益已更新，请重新核价')
  const received = p.method === 'balance' ? due : natural(p.received, '线下实收')
  const order = await booking.createPaidOrder(ctx, {business: activity.kind, title: activity.title,
    activityId: activity.id, courtId: activity.courtId, date: activity.date, start: activity.start, end: activity.end,
    memberId, guestName, guestPhone, discount, cancelAt, levelId, courtName: activity.courtName, original: activity.fee, due, method: p.method, received})
  // A shared activity write serializes two bookings competing for the last place.
  await ctx.db.put('activities', activity.id, {...activity, revision: activity.revision + 1})
  return order
}

async function proceed(ctx, p) {
  ctx.requireAdmin()
  const {activity} = await roster(ctx, p)
  demand(activity.needsDecision, '当前场次无需确认继续举行')
  const row = await local(ctx, 'activities', p.id, '场次')
  await ctx.db.put('activities', row.id, {...row, proceed: true, decisionBy: ctx.actor.id, decisionAt: ctx.now})
  return {id: row.id}
}

async function cancel(ctx, p) {
  ctx.requireAdmin()
  const row = await local(ctx, 'activities', p.id, '场次')
  if (row.status === 'cancelled') return {done: true, remaining: 0}
  const reason = row.reason || required(p.reason, '取消原因', 200)
  const live = (await ordersFor(ctx, row.id)).filter(o => o.status === 'confirmed' || o.status === 'pending')
  const batch = live.slice(0, stepSize)
  // Release only the activity's reservation. Any separate closure remains effective.
  if (row.status === 'open') await booking.releaseSchedule(ctx, row)
  for (const order of batch) await booking.cancelPaidOrder(ctx, order, reason)
  const remaining = live.length - batch.length
  await ctx.db.put('activities', row.id, {...row, status: remaining ? 'closing' : 'cancelled',
    reason, closedAt: row.closedAt || ctx.now, closedBy: row.closedBy || ctx.actor.id, revision: row.revision + 1})
  return {done: !remaining, remaining}
}

async function createTrial(ctx, p) {
  const date = day(p.date)
  demand(instant(date, p.start) > ctx.now, '上课时间须晚于当前时间')
  const court = await local(ctx, 'courts', p.courtId, '场地')
  const coach = await findCoach(ctx, p.coachId)
  const received = natural(p.received, '实收金额')
  demand(paymentMethod(p.method) === 'offline' || (!received && !p.method), '请选择线下收款方式')
  const trial = {id: ctx.id(), storeId: ctx.storeId, title: booking.titles.trial, kind: 'trial',
    date, start: p.start, end: p.end, courtId: court.id, courtName: court.name, coachId: coach.id, coachName: coach.name,
    guestName: required(p.guestName, '散客称呼'), guestPhone: optional(p.guestPhone, '手机号', 30),
    note: optional(p.note, '备注', 200), received, method: 'offline', status: 'scheduled',
    createdAt: ctx.now, actorId: ctx.actor.id, actorName: ctx.actor.name}
  trial.coachResourceId = await booking.reserveSchedule(ctx, trial)
  await ctx.db.put('trials', trial.id, trial)
  await trialEntry(ctx, trial, 'offline')
  return trial
}

async function trialEntry(ctx, trial, kind) {
  const id = ctx.id()
  await ctx.db.put('ledger', id, {id, storeId: ctx.storeId, day: ctx.today, createdAt: ctx.now,
    actorId: ctx.actor.id, actorName: ctx.actor.name, memberId: '', refId: trial.id,
    business: 'trial', kind, amount: trial.received, method: paymentMethod(trial.method), note: booking.titles.trial})
}

async function trialList(ctx, p) {
  const filter = {storeId: ctx.storeId, date: day(p.date || ctx.today)}
  if (p.status) filter.status = p.status
  const coach = p.coachId ? await findCoach(ctx, p.coachId) : null
  const rows = (await ctx.db.list('trials', filter)).filter(row => !coach || matchesId(coach, row.coachId))
    .sort((a,b) => a.start.localeCompare(b.start))
  return {rows:rows.map(row => ({...row,title:booking.titles.trial})), arranged: rows.filter(r => r.status !== 'cancelled').length, attended: rows.filter(r => r.status === 'completed').length}
}

async function cancelTrial(ctx, p) {
  demand(p.status === 'cancelled', '体验课到课或缺席仅可由本次授课教练登记')
  const row = await local(ctx, 'trials', p.id, '体验课')
  demand(row.status === 'scheduled', '该记录已办理')
  const reason = required(p.reason, '取消原因', 200)
  await booking.releaseSchedule(ctx, row)
  await ctx.db.put('trials', row.id, {...row, status: 'cancelled', reason,
    refundStatus: row.received ? 'pending' : 'none', updatedAt: ctx.now, updatedBy: ctx.actor.id})
  return {id: row.id}
}

async function refundTrial(ctx, p) {
  const row = await local(ctx, 'trials', p.id, '体验课')
  if (row.refundStatus === 'refunded') return {id: row.id}
  demand(row.status === 'cancelled' && row.refundStatus === 'pending' && paymentMethod(row.method) === 'offline', '没有待登记的线下退款')
  await trialEntry(ctx, row, 'refund')
  await ctx.db.put('trials', row.id, {...row, refundStatus: 'refunded', refundedAt: ctx.now, refundedBy: ctx.actor.id})
  return {id: row.id}
}

async function busy(ctx, p) {
  return booking.coachCalendar(ctx, p.coachId, day(p.date))
}

const actions = {
  'activities.options': options, 'activities.list': list, 'activities.roster': roster,
  'activities.create': create, 'activities.quote': (ctx,p) => enrollment(ctx,p,false),
  'activities.enroll': (ctx,p) => enrollment(ctx,p,true), 'activities.proceed': proceed,
  'activities.cancel': cancel, 'activities.trialList': trialList, 'activities.createTrial': createTrial,
  'activities.trialStatus': cancelTrial, 'activities.refundTrial': refundTrial, 'activities.busy': busy
}
const writes = ['create','enroll','proceed','cancel','createTrial','trialStatus','refundTrial'].map(n => 'activities.' + n)
module.exports = {actions, writes, summarize, enrollmentPrice}
