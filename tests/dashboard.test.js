const test = require('node:test')
const assert = require('node:assert/strict')
const {makeHarness} = require('./support')

const date = '2026-12-02'
const now = Date.parse(date + 'T09:00:00+08:00')
const court = {id:'court-a', name:'一号场', number:'1', storeId:'a', open:'09:00', close:'13:00'}
const zero = {total:0, occupied:0, held:0, blocked:0, available:0, unavailable:0}

test('today combines service-day counts and saleable half-hours, and reflects closures and cancellations', async () => {
  const h = makeHarness({
    courts:[court, {...court, id:'other', storeId:'b'}],
    prices:[{id:'price', storeId:'a', start:'09:00', end:'12:30', price:1000}],
    coaches:[{id:'coach', name:'教练', storeIds:['a']}]
  }, {now})
  const common = {date, courtId:court.id}
  const order = await h.run('booking.create', {...common, start:'10:00', end:'11:00', guestName:'访客', method:'cash', received:2000})
  const activity = await h.run('activities.create', {...common, kind:'open', title:'畅打', start:'11:00', end:'11:30', capacity:4, fee:2000})
  await h.run('activities.enroll', {id:activity.id, guestName:'报名', method:'cash', expectedDue:2000, received:2000})
  const trial = await h.run('activities.createTrial', {...common, coachId:'coach', guestName:'访客', start:'12:00', end:'12:30', received:0})
  await h.run('booking.block', {...common, start:'11:30', end:'12:00', reason:'维护'})

  const result = await h.run('dashboard.overview', {date:'2027-01-01', allStores:true})
  assert.equal(result.date, date)
  assert.equal(result.updatedAt, now)
  assert.equal(result.storeId, 'a')
  assert.deepEqual([result.bookings,result.activities,result.trials], [1,1,1])
  assert.deepEqual(result.activityCounts, {group:0,open:1,event:0})
  // 09:00 has already started, 09:30 is saleable, 12:30 has no price.
  assert.deepEqual(result.slots, {total:8, occupied:4, held:0, blocked:1, available:1, unavailable:2})
  assert.deepEqual(result.courts, [{id:court.id, name:court.name, ...result.slots}])
  assert.equal(result.finance.received, 4000)

  await h.run('booking.cancel', {id:order.id, by:'store', reason:'临时取消'})
  await h.run('activities.cancel', {id:activity.id, reason:'临时取消'})
  await h.run('activities.trialStatus', {id:trial.id, status:'cancelled', reason:'临时取消'})
  const cancelled = await h.run('dashboard.overview')
  assert.deepEqual([cancelled.bookings,cancelled.activities,cancelled.trials], [0,0,0])
  assert.deepEqual(cancelled.activityCounts, {group:0,open:0,event:0})
  assert.deepEqual(cancelled.slots, {...result.slots, occupied:0, available:5})
  assert.equal(cancelled.finance.received, 4000)
  assert.equal(cancelled.finance.refund, 0)
  await h.run('booking.refund', {id:order.id})
  assert.equal((await h.run('dashboard.overview')).finance.refund, 2000)
})

test('finance follows the China ledger day and current store, and excludes balance from gross receipts', async () => {
  const clock = Date.parse('2026-12-01T17:15:00Z')
  const h = makeHarness({ledger:[
    {id:'offline', storeId:'a', day:date, kind:'offline', amount:500},
    {id:'wx', storeId:'a', day:date, kind:'wechat', amount:300},
    {id:'balance', storeId:'a', day:date, kind:'balance', amount:900},
    {id:'refund', storeId:'a', day:date, kind:'refund', amount:200},
    {id:'adjust', storeId:'a', day:date, kind:'adjust', amount:3000},
    {id:'yday', storeId:'a', day:'2026-12-01', kind:'offline', amount:600},
    {id:'other', storeId:'b', day:date, kind:'offline', amount:7000}
  ]}, {now:clock})
  const manager = {id:'manager', name:'店长', role:'manager', storeId:'a'}
  const result = await h.run('dashboard.overview', {}, {actor:manager})
  const report = await h.run('booking.report', {date}, {actor:manager})
  assert.equal(result.date, date)
  assert.deepEqual(result.finance, {...report.totals, received:800})
  assert.deepEqual(result.courts, [])
  assert.deepEqual(result.slots, zero)
  assert.equal((await h.run('dashboard.overview', {}, {storeId:'b'})).finance.received, 7000)
})

test('desk dashboard does not query the ledger or honor a requested store or role override', async () => {
  const h = makeHarness({}, {now})
  const actor = {id:'front', name:'前台', role:'desk', storeId:'a'}
  const list = h.db.list
  h.db.list = (collection, filters) => {
    assert.notEqual(collection, 'ledger')
    return list(collection, filters)
  }
  const own = await h.run('dashboard.overview', {role:'merchant', storeId:'b', allStores:true}, {actor})
  assert.equal(own.finance, null)
  assert.equal(own.storeId, 'a')
  await assert.rejects(h.run('dashboard.overview', {}, {actor, storeId:'b'}), /此门店的权限/)
  await assert.rejects(h.run('dashboard.overview', {}, {actor:{...actor, enabled:false}}), /员工权限/)
})
