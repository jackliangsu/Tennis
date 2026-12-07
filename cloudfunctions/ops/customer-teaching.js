'use strict'

const booking = require('./booking')
const {matchesId} = require('./coaches')

function demand(condition, message) {
  if (!condition) throw new Error(message)
}

async function teachingStores(ctx) {
  if (!ctx.member) return []
  const coaches = await ctx.db.list('coaches', {memberId: ctx.member.id})
  const stores = await Promise.all(coaches.map(async coach => {
    const store = await ctx.db.get('stores', coach.storeId)
    return store && {id: store.id, name: store.name, coachName: coach.name,
      canSchedule: store.enabled !== false && coach.enabled !== false}
  }))
  return stores.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
}

async function ownCoach(ctx) {
  demand(ctx.member && ctx.store, '请使用本店已授权的教练账号')
  const coaches = await ctx.db.list('coaches', {memberId: ctx.member.id})
  const coach = coaches.find(row => row.storeId === ctx.storeId)
  demand(coach, '当前账号没有本店教学授权')
  return coach
}

function day(value) {
  const date = new Date(value + 'T00:00:00Z')
  demand(typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value, '请选择有效日期')
  return value
}

function duration(start, end) {
  const minute = clock => {
    demand(typeof clock === 'string' && /^(?:(?:[01]\d|2[0-3]):(?:00|30)|24:00)$/.test(clock), '请选择整点或半点')
    return Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3))
  }
  const hours = (minute(end) - minute(start)) / 60
  demand(hours > 0, '结束时间须晚于开始时间')
  return hours
}

function applies(holding, coach) {
  return holding.storeId === coach.storeId && (holding.coachIds || []).some(id => matchesId(coach, id))
}

function usable(course, date, hours) {
  return !course.revoked && course.startsOn <= date && date <= course.expiresOn && course.remainingHours >= hours
}

function courseOrder(a, b) {
  return a.expiresOn.localeCompare(b.expiresOn) || a.id.localeCompare(b.id)
}

async function teachingDay(ctx, p) {
  const coach = await ownCoach(ctx)
  const date = day(p.date || ctx.today)
  const filter = {storeId: ctx.storeId, date}
  const [lessons, trials, groups, holdings, calendar, coachCalendar] = await Promise.all([
    ctx.db.list('lessons', filter), ctx.db.list('trials', filter), ctx.db.list('activities', filter),
    ctx.db.list('holdings', {storeId: ctx.storeId}), booking.calendar(ctx, {date}),
    booking.coachCalendar(ctx, coach.id, date)
  ])
  const mine = row => matchesId(coach, row.coachId)
  const relatedCourses = holdings.filter(h => applies(h, coach) && !h.revoked).sort(courseOrder)
  const studentIds = [...new Set(relatedCourses.map(h => h.memberId))]
  const students = (await Promise.all(studentIds.map(id => ctx.db.get('members', id)))).filter(Boolean).map(member => ({
    id: member.id, name: member.name, number: member.number,
    courses: relatedCourses.filter(h => h.memberId === member.id).map(({id,name,startsOn,expiresOn,remainingHours}) =>
      ({id,name,startsOn,expiresOn,remainingHours}))
  }))
  const ownGroups = groups.filter(g => g.kind === 'group' && mine(g))
  const roster = ownGroups.length ? await ctx.db.list('orders', filter) : []
  const schedule = [...lessons.filter(mine), ...trials.filter(mine), ...ownGroups].map(row => {
    const {id, kind, start, end, status, courtName} = row
    const mayAttend = kind === 'trial' && status === 'scheduled' &&
      Date.parse(date + 'T' + start + ':00+08:00') <= ctx.now
    return {id,kind,start,end,status,courtName,title:kind === 'trial' ? '体验课' : row.title,
      studentName: row.studentName || row.guestName || '', mayAttend,
      attendees: kind === 'group' ? roster.filter(o => o.activityId === id && o.status === 'confirmed').map(o => o.customerName) : []}
  }).sort((a,b) => a.start.localeCompare(b.start))
  const courts = calendar.courts.map(({id,name,slots}) => ({id, name,
    free: slots.filter(slot => slot.status === 'free' && Date.parse(date + 'T' + slot.start + ':00+08:00') > ctx.now &&
      !coachCalendar.some(busy => busy.start < slot.end && busy.end > slot.start)).map(slot => slot.start)}))
  return {date, canSchedule: coach.enabled !== false && ctx.store.enabled !== false, schedule, students, courts,
    otherBusy: coachCalendar.filter(slot => !slot.refId).map(({start,end}) => ({start,end}))}
}

async function changeHours(ctx, lesson, holding, delta, business, note) {
  const before = {remainingHours:holding.remainingHours, expiresOn:holding.expiresOn}
  const after = {...before, remainingHours:holding.remainingHours + delta}
  await ctx.db.put('holdings', holding.id, {...holding, ...after})
  const id = ctx.id()
  await ctx.db.put('changes', id, {id, storeId:ctx.storeId, memberId:lesson.memberId, holdingId:holding.id,
    business, refId:lesson.id, before, after, note, day:ctx.today, createdAt:ctx.now,
    actorId:ctx.actor.id, actorName:lesson.coachName})
}

async function scheduleLesson(ctx, p) {
  const coach = await ownCoach(ctx)
  demand(ctx.store.enabled !== false && coach.enabled !== false, '门店或教练已停用，无法安排新课')
  const date = day(p.date)
  const hours = duration(p.start, p.end)
  demand(typeof p.memberId === 'string' && p.memberId, '请选择学员')
  const courses = (await ctx.db.list('holdings', {storeId:ctx.storeId, memberId:p.memberId}))
    .filter(h => applies(h, coach) && usable(h, date, hours)).sort(courseOrder)
  const holding = p.holdingId ? courses.find(h => h.id === p.holdingId) : courses[0]
  demand(holding, '没有适用且余量足够的个人课程，请重新选择')
  const [student, court] = await Promise.all([ctx.db.get('members', holding.memberId), ctx.db.get('courts', p.courtId)])
  demand(student && court && court.storeId === ctx.storeId, '学员或本店场地不存在')
  const lesson = {id:ctx.id(), storeId:ctx.storeId, memberId:student.id, studentName:student.name, holdingId:holding.id,
    title:holding.name, kind:'lesson', date, start:p.start, end:p.end, hours, status:'scheduled',
    coachId:coach.id, coachName:coach.name, courtId:court.id, courtName:court.name, createdAt:ctx.now, actorId:ctx.actor.id}
  lesson.coachResourceId = await booking.reserveSchedule(ctx, lesson)
  await ctx.db.put('lessons', lesson.id, lesson)
  await changeHours(ctx, lesson, holding, -hours, 'lessonBook', '安排正式私教课')
  return {id:lesson.id}
}

async function ownRecord(ctx, collection, id, coach) {
  const row = await ctx.db.get(collection, id)
  demand(row && row.storeId === ctx.storeId && matchesId(coach, row.coachId), '仅可办理本人在本店的课程')
  return row
}

async function cancelLesson(ctx, p) {
  const coach = await ownCoach(ctx)
  const lesson = await ownRecord(ctx, 'lessons', p.id, coach)
  if (lesson.status === 'cancelled') return {id:lesson.id}
  demand(lesson.status === 'scheduled', '当前课程不能取消')
  const holding = await ctx.db.get('holdings', lesson.holdingId)
  demand(holding && holding.storeId === ctx.storeId && holding.memberId === lesson.memberId, '原个人课程不存在')
  await booking.releaseSchedule(ctx, lesson)
  await changeHours(ctx, lesson, holding, lesson.hours, 'lessonCancel', '取消正式私教课')
  await ctx.db.put('lessons', lesson.id, {...lesson, status:'cancelled', cancelledAt:ctx.now, cancelledBy:ctx.actor.id})
  return {id:lesson.id}
}

async function attendTrial(ctx, p) {
  const coach = await ownCoach(ctx)
  const trial = await ownRecord(ctx, 'trials', p.id, coach)
  demand(['completed', 'absent'].includes(p.status), '请选择已完成或缺席')
  demand(trial.status === 'scheduled', '该体验课已办理')
  demand(Date.parse(trial.date + 'T' + trial.start + ':00+08:00') <= ctx.now, '开课后才能登记到课')
  await ctx.db.put('trials', trial.id, {...trial, status:p.status, updatedAt:ctx.now, updatedBy:ctx.actor.id,
    attendanceCoachId:coach.id, attendanceCoachName:coach.name})
  return {id:trial.id}
}

const actions = {
  'customer.teachingStores': teachingStores, 'customer.teachingDay': teachingDay,
  'customer.scheduleLesson': scheduleLesson, 'customer.cancelLesson': cancelLesson, 'customer.attendTrial': attendTrial
}
module.exports = {actions, writes:['customer.scheduleLesson', 'customer.cancelLesson', 'customer.attendTrial'], teachingStores}
