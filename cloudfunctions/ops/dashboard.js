'use strict'

const {calendar, report} = require('./booking')

function emptySlots() {
  return {total:0, occupied:0, held:0, blocked:0, available:0, unavailable:0}
}

async function overview(ctx) {
  const {storeId, today:date, now} = ctx
  const filter = {storeId, date}
  const [schedule, orders, activities, trials, dayReport] = await Promise.all([
    calendar(ctx, {date}),
    ctx.db.list('orders', filter),
    ctx.db.list('activities', filter),
    ctx.db.list('trials', filter),
    ctx.actor.role === 'desk' ? null : report(ctx, {date})
  ])

  const slots = emptySlots()
  const courts = schedule.courts.map(court => {
    const counts = emptySlots()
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
  const active = activities.filter(row => row.status === 'open')
  const activityCounts = {group:0, open:0, event:0}
  for (const row of active) {
    if (Object.prototype.hasOwnProperty.call(activityCounts, row.kind)) activityCounts[row.kind]++
  }
  const totals = dayReport && dayReport.totals
  return {
    storeId, date, updatedAt:now,
    bookings:orders.filter(o => o.business === 'booking' && o.status === 'confirmed').length,
    activities:active.length, activityCounts,
    trials:trials.filter(t => t.status !== 'cancelled').length,
    slots, courts,
    finance:totals ? {...totals, received:totals.wechat + totals.offline} : null
  }
}

module.exports = {actions:{'dashboard.overview':overview}, writes:[]}
