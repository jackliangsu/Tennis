const test = require('node:test')
const assert = require('node:assert/strict')
const {makeHarness} = require('./support')

const day = '2026-12-01'
const now = Date.parse(day + 'T08:00:00+08:00')
const schedule = {courtId:'court', date:day, start:'15:00', end:'15:30'}
function setup() {
  return makeHarness({
    courts:[{id:'court', storeId:'a', number:'1', name:'一号场', open:'08:00', close:'22:00'}],
    prices:[{id:'price', storeId:'a', start:'08:00', end:'22:00', price:1500}],
    coaches:[{id:'coach', name:'陈教练', storeIds:['a']}],
    members:[{id:'member', name:'张同学', balance:4000}]
  }, {now})
}

test('booking accepts only balance or offline, and canonicalizes older clients in both the order and receipt', async () => {
  const payload = {...schedule, guestName:'张同学', received:1500}
  for (const method of ['offline', 'cash', 'offlineWechat', 'card', 'other']) {
    const h = setup()
    const order = await h.run('booking.create', {...payload, method})
    assert.equal(order.method,'offline')
    const entries = await h.db.list('ledger', {refId:order.id})
    assert.deepEqual(entries.map(x => [x.kind,x.method,x.amount]), [['offline','offline',1500]])
  }
  const h = setup()
  await assert.rejects(h.run('booking.create', {...payload,method:'wechat'}), /收款方式/)
  await assert.rejects(h.run('booking.create', {...payload,method:'balance'}), /关联注册用户/)
  const balance = await h.run('booking.create', {...payload, method:'balance', memberId:'member'})
  assert.equal(balance.method, 'balance')
  assert.equal((await h.db.get('members','member')).balance, 2500)
  await h.run('booking.cancel', {id:balance.id, by:'store', reason:'临时停场'})
  const report = await h.run('booking.report', {date:day, method:'balance'})
  assert.deepEqual([report.totals.balance,report.totals.refund,report.totals.offline], [1500,1500,0])
  assert.equal((await h.db.get('members','member')).balance, 4000)
})

test('a legacy booking and trial can be refunded exactly once and the new records use offline', async () => {
  const h = setup()
  const common = {storeId:'a', date:day, status:'cancelled', refundStatus:'pending', received:1000}
  await h.db.put('orders','old-order',{...common, business:'open', due:1500, method:'card'})
  await h.db.put('trials','old-trial',{...common, method:'offlineWechat'})
  for (let i=0; i<2; i++) {
    await h.run('booking.refund', {id:'old-order'})
    await h.run('activities.refundTrial', {id:'old-trial'})
  }
  const result = await h.run('booking.report', {date:day, method:'offline'})
  assert.deepEqual(result.entries.map(r => r.method), ['offline','offline'])
  assert.equal(result.totals.refund, 2000)
  assert.equal((await h.db.get('orders','old-order')).method,'card')
  assert.equal((await h.db.get('trials','old-trial')).method,'offlineWechat')
})

test('all activity types reject mismatched counter receipts before taking the last place', async () => {
  for (const kind of ['group','open','event']) {
    const h = setup()
    const activity = await h.run('activities.create', {...schedule,kind,title:'活动',coachId:'coach',capacity:1,fee:1500})
    const enrollment = {id:activity.id,guestName:'顾客',method:'offlineWechat',expectedDue:1500}
    await assert.rejects(h.run('activities.enroll',enrollment),/线下实收/)
    for (const received of [0,1000,1600]) {
      await assert.rejects(h.run('activities.enroll',{...enrollment,received}),/全额收款/)
    }
    assert.deepEqual(await h.db.list('orders'),[])
    assert.deepEqual(await h.db.list('ledger'),[])
    assert.equal((await h.run('activities.roster',{id:activity.id})).activity.available,1)
    const order = await h.run('activities.enroll',{...enrollment,received:1500})
    assert.equal(order.received,1500)
  }
})

test('trial receipts, activity enrollments and member top-ups record offline receipts separately from balances', async () => {
  const h = setup()
  const trial = {...schedule, coachId:'coach', guestName:'访客', received:500}
  await assert.rejects(h.run('activities.createTrial', {...trial, method:'balance'}), /线下收款/)
  await assert.rejects(h.run('activities.createTrial', {...trial, method:'wechat'}), /线下收款/)
  assert.equal((await h.run('activities.createTrial',{...trial, method:'offline'})).method, 'offline')
  const activity = await h.run('activities.create', {...schedule,start:'16:00',end:'17:00',kind:'open',title:'畅打',fee:100,capacity:8})
  const registration = {id:activity.id, guestName:'访客', received:100, expectedDue:100}
  await assert.rejects(h.run('activities.enroll',{...registration,method:'balance'}), /关联注册用户/)
  assert.equal((await h.run('activities.enroll', {...registration,method:'other'})).method,'offline')
  const topUp = {memberId:'member', received:2000, delta:2000, note:'线下充值'}
  await assert.rejects(h.run('management.adjustBalance', {...topUp,method:'balance'}), /线下收款/)
  await h.run('management.adjustBalance', {...topUp,method:'offline'})
  const result = await h.run('booking.report', {date:day,method:'offline'})
  assert.equal(result.totals.offline, 2600)
  assert.deepEqual(result.entries.map(r => r.method), ['offline','offline','offline'])
  assert.equal((await h.run('booking.report', {date:day,method:'balance'})).totals.adjust, 2000)
})

test('offline reports combine historical channels and refunds without mixing stores, online receipts, or balances', async () => {
  const h = setup()
  const record = {storeId:'a', day, amount:100, business:'booking', kind:'offline'}
  const rows = [
    {id:'cash',method:'cash'}, {id:'scan',method:'offlineWechat'}, {id:'card',method:'card'},
    {id:'other',method:'other'}, {id:'new',method:'offline'}, {id:'unlabelled-receipt'},
    {id:'old-refund',kind:'refund',method:'cash'}, {id:'online',kind:'wechat',method:'wechat'},
    {id:'unknown-refund',kind:'refund'}, {id:'online-refund',kind:'refund',method:'wechat'},
    {id:'balance-refund',kind:'refund',method:'balance'}, {id:'balance',kind:'balance',method:'balance'},
    {id:'other-store',storeId:'b',method:'cash'}, {id:'other-day',day:'2026-11-30',method:'cash'},
    {id:'other-business',business:'trial',method:'cash'}
  ]
  for (const row of rows) await h.db.put('ledger', row.id, {...record,...row})
  const {totals,entries} = await h.run('booking.report',{date:day,business:'booking',method:'offline'})
  assert.deepEqual(totals, {offline:600, refund:100, wechat:0, balance:0, adjust:0})
  assert.deepEqual(entries.map(e=>e.id).sort(), ['card','cash','new','old-refund','other','scan','unlabelled-receipt'])
  const summary = await h.run('booking.report',{date:day,allStores:true,business:'booking',method:'offline'})
  assert.equal(summary.totals.offline,700)
  assert.equal((await h.run('session.open')).unifiedOfflinePayments,true)
})
