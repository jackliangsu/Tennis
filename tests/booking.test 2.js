const test = require('node:test')
const assert = require('node:assert/strict')
const { makeHarness } = require('./support')

const date = '2026-12-02'
const now = Date.parse('2026-12-01T12:00:00+08:00')
const day = '2026-12-01'
const actorB = {id:'front-b',name:'B 店前台',role:'desk',storeId:'b'}
const bCourt = {id:'court-b',storeId:'b',name:'B 店一号场',number:'01',open:'08:00',close:'22:00'}
const aCourt = {...bCourt,id:'court-a',storeId:'a',name:'A 店一号场'}
const member = {id:'m1',name:'会员甲',number:'T001',levelId:'silver',expiresOn:'2026-12-10',balance:0}
const silver = {id:'silver',advanceDays:14,bookingDiscount:90,groupDiscount:90,openDiscount:80}

function setup() {
  const prices = []
  for (const storeId of ['a','b']) {
    for (const [start,end,price] of [['08:00','18:00',4000],['18:00','22:00',6000]]) {
      prices.push({id:storeId+start,storeId,courtId:'',date:'',weekday:-1,start,end,price})
    }
  }
  return makeHarness({
    stores:[{id:'a',name:'A 店'},{id:'b',name:'B 店'}],courts:[aCourt,bCourt],prices,
    members:[member],levels:[silver],coaches:[{id:'coach',name:'共享教练',storeIds:['a','b']}],
    settings:[{id:'global',advanceDays:3,cancelHours:{booking:2,group:2,open:2,event:24}}]
  },{now})
}
const visit = {courtId:'court-a',date,start:'17:30',end:'18:30',guestName:'访客甲',method:'cash'}
function slotAt(calendar,index) {
  return calendar.courts[0].slots.find(x => x.start === index)
}

test('停用门店暂停新业务，保留历史收退款、临时停场和其他门店营业', async () => {
  const h = setup()
  const sale = {...visit, received:10000}
  const retry = {requestId:'same-booking'}
  const order = await h.run('booking.create', sale, retry)
  await h.run('booking.block', {...visit, start:'10:00', end:'10:30', reason:'维修'})
  await h.run('management.disableStore')
  // A stale profile edit must preserve the latest operating status.
  await h.run('management.saveStore', {id:'a', name:'A 店', address:'体育路 1 号', enabled:true})
  const employee = {actor:{id:'clerk-a', role:'desk', storeId:'a'}}
  assert.equal((await h.run('session.open', {}, employee)).stores[0].enabled, false)
  const closed = await h.run('booking.calendar', {date}, employee)
  assert.equal(slotAt(closed,'17:30').refId, order.id)
  assert.equal(slotAt(closed,'19:30').status, 'blocked')
  assert.equal((await h.run('dashboard.overview')).slots.available, 0)
  for (const action of ['booking.quote','booking.create','management.adjustBalance','management.setMembership','management.grant']) {
    await assert.rejects(h.run(action, sale), /门店已停用/)
  }
  assert.equal((await h.run('booking.create', sale, retry)).id, order.id)
  assert.equal((await h.run('booking.quote', {...visit,courtId:'court-b'}, {storeId:'b'})).due, 10000)
  await h.run('booking.cancel', {id:order.id, by:'store', reason:'停业'}, employee)
  await h.run('booking.refund', {id:order.id}, employee)
  const report = await h.run('booking.report', {date:day})
  assert.equal(report.totals.offline, 10000)
  assert.equal(report.totals.refund, 10000)
  assert.equal(slotAt(await h.run('booking.calendar', {date}), '17:30').status, 'blocked')
  await h.run('management.enableStore')
  const reopened = await h.run('booking.calendar', {date})
  assert.equal(slotAt(reopened,'17:30').status, 'free')
  assert.equal(slotAt(reopened,'10:00').status, 'blocked')
  assert.equal((await h.run('booking.create', sale)).status, 'confirmed')
})

test('quotes each half-hour, applies active membership once and preserves submitted terms',async () => {
  const h = setup()
  const payload = {...visit,memberId:'m1'}
  const offer = await h.run('booking.quote',payload)
  assert.deepEqual(offer.segments.map(row=>row.price),[4000,6000])
  assert.equal(offer.original,10000)
  assert.equal(offer.due,9000)
  assert.equal(offer.advanceDays,14)
  const clerk = {actor:{id:'desk-a',name:'A 店前台',role:'desk',storeId:'a'}}
  for (const received of [undefined,0,8000,10000]) {
    for (const actor of [clerk,{}]) {
      await assert.rejects(h.run('booking.create',{...payload,expectedDue:9000,received},actor),/全额收款/)
    }
  }
  assert.deepEqual(await h.db.list('orders'),[])
  assert.deepEqual(await h.db.list('ledger'),[])
  assert.equal(slotAt(await h.run('booking.calendar',{date}),'17:30').status,'free')
  const created = await h.run('booking.create',{...payload,expectedDue:9000,received:9000,cancelAt:1,coachId:'coach'})
  assert.equal(created.cancelAt,Date.parse(date+'T15:30:00+08:00'))
  assert.equal((await h.db.list('resourceDays',{resource:'coach'})).length,0)
  await h.run('management.saveLevel',{...silver,bookingDiscount:70,name:'银卡'})
  assert.equal((await h.run('booking.orders',{keyword:created.id}))[0].due,9000)
  const later = {...payload,start:'19:00',end:'19:30'}
  assert.equal((await h.run('booking.quote',later)).due,4200)
  await assert.rejects(h.run('booking.create',{...later,expectedDue:5400}),/报价/)
  await assert.rejects(h.run('booking.quote',{...visit,date:'2026-12-05'}),/提前/)
  assert.equal((await h.run('booking.quote',{...payload,date:'2026-12-05'})).due,7000)
})

test('narrow date, court and weekday rules override defaults; equal-priority overlap rolls back',async () => {
  const h = setup()
  const params = {start:'17:00',end:'18:00',price:7000}
  const weekday = new Date(date).getUTCDay()
  await h.run('booking.savePrice',{...params,weekday})
  await h.run('booking.savePrice',{...params,courtId:'court-a',price:8000})
  await h.run('booking.savePrice',{...params,courtId:'court-a',date,price:9500})
  await assert.rejects(h.run('booking.savePrice',{...params,courtId:'court-a',date,price:500}),/重叠/)
  assert.equal((await h.run('booking.quote',visit)).original,15500)
  await assert.rejects(h.run('booking.savePrice',{...params,courtId:'court-b'}),/权限/)
})

test('concurrent overlapping requests make only one receipt and roll back remaining selected times',async () => {
  const h = setup()
  const contenders = [{...visit,received:10000},{...visit,start:'18:00',end:'19:00',received:12000}]
  const entries = await Promise.allSettled(contenders.map(p=>h.run('booking.create',p)))
  assert.equal(entries.filter(e => e.status === 'fulfilled').length,1)
  const winner = entries.find(e => e.status === 'fulfilled').value
  const calendar = await h.run('booking.calendar',{date})
  assert.equal(calendar.courts[0].slots.filter(s=>s.status === 'occupied').length,2)
  assert.equal(slotAt(calendar,winner.start).refId,winner.id)
  assert.equal((await h.db.list('ledger',{kind:'offline'})).length,1)
  await assert.rejects(h.run('booking.create',{...visit,start:'19:30',end:'20:00',memberId:'m1',method:'balance'}),/不足/)
  assert.equal(slotAt(await h.run('booking.calendar',{date}),'19:30').status,'free')
})

test('cross-store top-up and balance booking keep separate store ledgers, duplicate refund credits once',async () => {
  const h = setup()
  await h.run('management.adjustBalance',{memberId:'m1',delta:100000,received:100000,method:'cash',note:'到店充值'})
  const p = {...visit,courtId:'court-b',memberId:'m1',method:'balance',received:1}
  const staff = {actor:actorB,storeId:'b'}
  const created = await h.run('booking.create',p,{...staff,requestId:'same-charge'})
  const retry = await h.run('booking.create',p,{...staff,requestId:'same-charge'})
  assert.equal(retry.id,created.id)
  assert.equal(created.received,9000)
  assert.equal((await h.db.get('members','m1')).balance,91000)
  assert.equal((await h.run('booking.report',{date:day})).totals.offline,100000)
  const reportB = await h.run('booking.report',{date:day},{storeId:'b'})
  assert.equal(reportB.totals.offline,0)
  assert.equal(reportB.totals.balance,9000)
  const detailB = await h.run('management.memberDetail',{memberId:'m1'},staff)
  assert.equal(detailB.ledger.length,1)
  assert.equal(detailB.ledger[0].storeId,'b')
  await assert.rejects(h.run('booking.report',{date:day,allStores:true},staff),/权限/)
  const cancel = {id:created.id,by:'store',reason:'维修'}
  await h.run('booking.cancel',cancel,staff)
  await h.run('booking.cancel',cancel,staff)
  assert.equal((await h.db.get('members','m1')).balance,100000)
  assert.equal((await h.db.list('ledger',{kind:'refund'})).length,1)
})

test('closures preserve affected bookings and activities until individually processed',async () => {
  const h = setup()
  const booking = await h.run('booking.create',{...visit,received:10000})
  const activity = await h.run('activities.create',{kind:'group',title:'入门团课',courtId:'court-a',coachId:'coach',date,start:'19:00',end:'20:00',fee:5000,capacity:3})
  const blocked = await h.run('booking.block',{courtId:'court-a',date,start:'17:30',end:'20:00',reason:'维修'})
  assert.deepEqual(new Set(blocked.affected.map(r=>r.id)),new Set([booking.id,activity.id]))
  await h.run('activities.cancel',{id:activity.id,reason:'临时停场'})
  await assert.rejects(h.run('booking.create',{...visit,start:'19:00',end:'19:30'}),/停用/)
  await h.run('booking.unblock',{id:blocked.id})
  const calendar = await h.run('booking.calendar',{date})
  assert.equal(slotAt(calendar,'17:30').refId,booking.id)
  assert.equal(slotAt(calendar,'19:00').status,'free')
  assert.equal((await h.run('booking.closures',{date}))[0].affected.length,2)
})

test('coach conflict spans stores, other-store calendar gives busy times only',async () => {
  const h = setup()
  const shared = {kind:'group',title:'A 店团课',courtId:'court-a',coachId:'coach',date,start:'19:00',end:'20:00',fee:1200,capacity:3}
  await h.run('activities.create',shared)
  await assert.rejects(h.run('activities.create',{...shared,courtId:'court-b',end:'20:30'},{storeId:'b'}),/教练时段冲突/)
  const busy = await h.run('activities.busy',{coachId:'coach',date},{actor:actorB,storeId:'b'})
  assert.deepEqual(busy,[{start:'19:00',end:'20:00'}])
  assert.equal(slotAt(await h.run('booking.calendar',{date},{storeId:'b'}),'20:00').status,'free')
})

test('customer cancellation cutoff is exclusive; offline refunds are recorded only once when issued',async () => {
  const h = setup()
  const order = await h.run('booking.create',{...visit,method:'offlineWechat',received:10000})
  const cancelTime = {now:order.cancelAt}
  await assert.rejects(h.run('booking.cancel',{id:order.id,by:'customer'},cancelTime),/截止/)
  await h.run('booking.cancel',{id:order.id,by:'store',reason:'风大停场'},cancelTime)
  assert.equal((await h.db.list('ledger',{kind:'refund'})).length,0)
  const receipt = await h.run('booking.refund',{id:order.id},cancelTime)
  await h.run('booking.refund',{id:order.id},cancelTime)
  assert.equal(receipt.refundStatus,'refunded')
  const report = await h.run('booking.report',{date,method:'offline'})
  assert.equal(report.entries.length,1)
  assert.equal(report.totals.refund,10000)
  const traced = await h.run('booking.trace',{refId:order.id,business:'booking'})
  assert.equal(traced.record.refundedAt,order.cancelAt)
  const manager = {id:'admin-b',storeId:'b',name:'B 店长',role:'manager'}
  await assert.rejects(h.run('booking.trace',{refId:order.id,storeId:'a'},{actor:manager}),/权限/)
})
