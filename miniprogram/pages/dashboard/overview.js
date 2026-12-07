const api = require('../../utils/api')

function summarizeCourts(schedule, date, now) {
  const empty = () => ({total:0, available:0, occupied:0, held:0, blocked:0, unavailable:0})
  const slots = empty()
  const courts = schedule.courts.map(court => {
    const counts = empty()
    for (const slot of court.slots) {
      let status = slot.status
      if (status === 'free') {
        const startsAt = Date.parse(date + 'T' + slot.start + ':00+08:00')
        status = slot.price != null && startsAt > now ? 'available' : 'unavailable'
      }
      counts[status]++
      slots[status]++
    }
    counts.total = court.slots.length
    slots.total += counts.total
    return {id:court.id, name:court.name, ...counts}
  })
  return {slots, courts}
}

function summarizeActivities(rows) {
  const active = rows.filter(row => row.status === 'open')
  const activityCounts = {group:0, open:0, event:0}
  for (const row of active) {
    if (Object.prototype.hasOwnProperty.call(activityCounts, row.kind)) activityCounts[row.kind]++
  }
  return {activities:active.length, activityCounts}
}

async function readOverview(session) {
  const {storeId, today:date} = session
  const scope = {storeId}
  let overview
  try {
    overview = await api.call('dashboard.overview', {}, scope)
  } catch (error) {
    // Only older cloud deployments lack this action. All other errors must reach the caller.
    if (!error.definitive || error.message !== '未知操作' || !date || api.session().storeId !== storeId) throw error
  }
  if (overview) {
    if (overview.activityCounts) return overview
    const rows = overview.activities === 0 ? [] : await api.call('activities.list', {date:overview.date}, scope)
    return {...overview, ...summarizeActivities(rows)}
  }
  const admin = ['manager','merchant'].includes(session.actor.role)
  const [schedule, bookings, activities, trials, totals] = await Promise.all([
    api.call('booking.calendar', {date}, scope),
    api.call('booking.orders', {date, business:'booking', status:'confirmed'}, scope).then(rows => rows.length),
    api.call('activities.list', {date}, scope).then(summarizeActivities),
    api.call('activities.trialList', {date}, scope).then(list => list.arranged),
    admin ? api.call('booking.report', {date}, scope).then(report => report.totals) : null
  ])
  const now = Date.now()
  return {
    storeId, date, updatedAt:now, bookings, ...activities, trials,
    ...summarizeCourts(schedule, date, now),
    finance:totals ? {...totals, received:totals.wechat + totals.offline} : null
  }
}

module.exports = {readOverview}
