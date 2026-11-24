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

async function readOverview(session) {
  const {storeId, today:date} = session
  const scope = {storeId}
  try {
    return await api.call('dashboard.overview', {}, scope)
  } catch (error) {
    // Only older cloud deployments lack this action. All other errors must reach the caller.
    if (!error.definitive || error.message !== '未知操作' || !date || api.session().storeId !== storeId) throw error
  }
  const admin = ['manager','merchant'].includes(session.actor.role)
  const [schedule, bookings, activities, trials, totals] = await Promise.all([
    api.call('booking.calendar', {date}, scope),
    api.call('booking.orders', {date, business:'booking', status:'confirmed'}, scope).then(rows => rows.length),
    api.call('activities.list', {date}, scope).then(rows => rows.filter(row => row.status === 'open').length),
    api.call('activities.trialList', {date}, scope).then(list => list.arranged),
    admin ? api.call('booking.report', {date}, scope).then(report => report.totals) : null
  ])
  const now = Date.now()
  return {
    storeId, date, updatedAt:now, bookings, activities, trials,
    ...summarizeCourts(schedule, date, now),
    finance:totals ? {...totals, received:totals.wechat + totals.offline} : null
  }
}

module.exports = {readOverview}
