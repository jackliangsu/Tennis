const test = require('node:test')
const assert = require('node:assert/strict')
const {makeHarness} = require('./support')
const {expirePending,canConfirm} = require('../cloudfunctions/ops/customer-commerce')

const date = '2026-12-02'
const now = Date.parse('2026-12-01T18:58:00+08:00')
const buyer = {actor:{id:'wx-member'}}
const second = {actor:{id:'wx-other'}}
const court = {id:'court',name:'一号场',number:'1',open:'17:00',close:'20:00',storeId:'a'}
const request = {courtId:court.id,date,start:'17:30',end:'18:30',expectedDue:9000}
const member = {id:'m',openid:'wx-member',name:'甲',number:'T01',levelId:'gold',expiresOn:date,balance:10000}
const activity = {id:'solo',storeId:'a',kind:'open',title:'畅打',courtId:'court',courtName:'一号场',date,start:'19:00',end:'20:00',
  cutoffAt:now+120000,fee:1000,capacity:1,minPeople:0,status:'open',revision:0}
function setup() {
  return makeHarness({members:[member,{...member,id:'other',openid:'wx-other',number:'T02'}],
    activities:[activity],courts:[court],levels:[{id:'gold',advanceDays:14,bookingDiscount:90,openDiscount:90}],
    prices:[{id:'before',storeId:'a',start:'17:00',end:'18:00',price:4000},{id:'after',storeId:'a',start:'18:00',end:'20:00',price:6000}]
  },{now})
}
const ctx = (db,time) => ({db,now:time,today:'2026-12-01',storeId:'a',actor:{id:'timer',name:'定时任务'}})
test('顾客日历仅公开已占用时段的业务类别，停场、锁定及未知类别不会泄露明细',async () => {
  const h = setup()
  await h.run('customer.holdBooking',request,buyer)
  const [day] = await h.db.list('resourceDays',{resource:'court'})
  const kinds = ['booking','group','open','event','trial','lesson','内部备注']
  const times = ['14:00','14:30','15:00','15:30','16:00','16:30','17:00']
  for (const [i,start] of times.entries()) {
    day.slots[start] = {kind:kinds[i],refId:'private-id',title:'私人课程信息'}
  }
  day.blocks['18:00'] = 'private-closure'
  await h.db.put('resourceDays',day.id,day)
  await h.db.put('courts',court.id,{...court,open:'14:00'})
  const {courts} = await h.run('customer.calendar',{date},second)
  const slots = courts[0].slots
  assert.deepEqual(slots.slice(0,times.length).map(s => s.kind),[...kinds.slice(0,-1),'other'])
  for (const s of slots.slice(0,times.length)) {
    assert.equal(s.status,'occupied')
    assert.deepEqual(Object.keys(s).sort(),['end','kind','price','start','status'])
  }
  assert.deepEqual(slots.find(s => s.start === '17:30'),{start:'17:30',end:'18:00',price:4000,status:'held'})
  assert.deepEqual(slots.find(s => s.start === '18:00'),{start:'18:00',end:'18:30',price:6000,status:'blocked'})
})

test('顾客日历区分过时和未定价，零元场地仍可订',async () => {
  const h = setup()
  await h.db.remove('prices','before')
  await h.db.put('prices','after',{storeId:'a',start:'18:00',end:'20:00',price:0})
  const {courts} = await h.run('customer.calendar',{date},{now:Date.parse(date+'T17:00:00+08:00')})
  assert.deepEqual(courts[0].slots.slice(0,3),[
    {start:'17:00',end:'17:30',price:null,status:'unavailable',reason:'past'},
    {start:'17:30',end:'18:00',price:null,status:'unavailable',reason:'unpriced'},
    {start:'18:00',end:'18:30',price:0,status:'free'}
  ])
})

test('本人核价锁定、余额支付退款，工作人员和线上用户共用同一时段',async () => {
  const h = setup()
  const offer = await h.run('customer.bookingQuote',{...request,memberId:'other'},buyer)
  assert.equal(offer.due,9000)
  assert.equal(offer.original,10000)
  assert.deepEqual(offer.segments.map(s => s.price),[4000,6000])
  const attempts = await Promise.allSettled([buyer,second].map(who => h.run('customer.holdBooking',request,who)))
  assert.equal(attempts.filter(r => r.status === 'fulfilled').length,1)
  const {id} = attempts[0].value
  await assert.rejects(h.run('booking.create',{...request,guestName:'访客',method:'cash',received:10000}),/冲突/)
  const grid = await h.run('customer.calendar',{date},second)
  const locked = grid.courts[0].slots.find(s => s.start === request.start)
  assert.equal(locked.status,'held')
  assert.equal(locked.refId,undefined)
  assert.equal((await h.run('customer.orders',{memberId:'m'},second)).rows.length,0)
  await assert.rejects(h.run('customer.payBalance',{id},second),/本人/)
  await assert.rejects(h.run('customer.cancelOrder',{id},second),/本人/)
  const stale = await h.db.get('orders',id)
  await h.run('customer.payBalance',{id},buyer)
  await h.run('customer.payBalance',{id},buyer)
  assert.equal((await expirePending(ctx(h.db,stale.expiresAt),stale)).status,'confirmed')
  assert.equal((await h.db.get('members','m')).balance,1000)
  assert.equal((await h.run('customer.calendar',{date},buyer)).courts[0].slots.find(s=>s.start===request.start).status,'occupied')
  await assert.rejects(h.run('customer.cancelOrder',{id},{...buyer,now:offer.cancelAt}),/截止/)
  await h.run('management.disableStore')
  await assert.rejects(h.run('customer.holdBooking',request,buyer),/停用/)
  await h.run('customer.cancelOrder',{id},buyer)
  await h.run('customer.cancelOrder',{id},buyer)
  assert.equal((await h.db.get('members','m')).balance,10000)
  assert.deepEqual((await h.db.list('ledger')).map(r => [r.kind,r.amount]),[['balance',9000],['refund',9000]])
})
test('过期时段可以立即重售，迟到的支付和重复释放不会覆盖新订单',async () => {
  const h = setup()
  const {id} = await h.run('customer.holdBooking',request,buyer)
  const pending = await h.db.get('orders',id)
  assert.equal(pending.expiresAt,now+300000)
  const after = pending.expiresAt
  await assert.rejects(h.run('customer.payBalance',{id},{...buyer,now:after}),/锁定/)
  assert.equal((await h.run('customer.orders',{},{...buyer,now:after})).rows[0].status,'cancelled')
  const sold = await h.run('booking.create',{...request,expectedDue:10000,guestName:'访客',received:10000,method:'cash'},{now:after})
  const system = ctx(h.db,after)
  assert.equal(await canConfirm({...system,now:after-1000,observedAt:after},pending),false)
  for (let i=0;i<2;i++) await expirePending(system,await h.db.get('orders',id))
  assert.equal((await h.run('booking.calendar',{date})).courts[0].slots.find(s=>s.start===request.start).refId,sold.id)
  assert.equal((await h.db.get('orders',id)).cancelReason,'超时未支付')
})
test('最后一席锁定五分钟，报名截止后原订单仍可付款；整场取消也会关闭未付订单',async () => {
  const h = setup()
  const payload = {id:activity.id,expectedDue:900}
  const {id} = await h.run('customer.holdActivity',payload,buyer)
  await assert.rejects(h.run('customer.holdActivity',payload,second),/满/)
  assert.equal((await h.run('customer.activities',{},second)).rows.length,0)
  await h.run('customer.payBalance',{id},{...buyer,now:now+240000})
  assert.equal((await h.db.get('orders',id)).status,'confirmed')
  assert.equal((await h.db.get('members','m')).balance,9100)
  const hh = setup()
  const pending = await hh.run('customer.holdActivity',payload,buyer)
  await hh.run('activities.cancel',{id:activity.id,reason:'降雨'})
  assert.equal((await hh.db.get('orders',pending.id)).status,'cancelled')
  await assert.rejects(hh.run('customer.payBalance',{id:pending.id},buyer),/锁定/)
  assert.equal((await hh.db.list('ledger')).length,0)
})
test('拒绝越权、未注册下单和不足额余额扣款',async () => {
  const h = setup()
  await assert.rejects(h.run('customer.holdBooking',{...request,memberId:'m'}),/注册/)
  await assert.rejects(h.run('customer.holdBooking',{...request,expectedDue:5},buyer),/报价/)
  const {id} = await h.run('customer.holdBooking',request,buyer)
  await h.db.put('members','m',{...member,balance:100})
  await assert.rejects(h.run('customer.payBalance',{id},buyer),/余额不足/)
  assert.equal((await h.db.get('members','m')).balance,100)
  assert.equal((await h.db.get('orders',id)).status,'pending')
  assert.equal((await h.db.list('ledger')).length,0)
})
test('免费报名、截止时提交和丢失回执后的重复提交',async () => {
  const h = setup()
  await h.db.put('activities',activity.id,{...activity,fee:0})
  const retry = {...buyer,requestId:'same-free-hold'}
  const payload = {id:activity.id,expectedDue:0}
  const first = await h.run('customer.holdActivity',payload,retry)
  assert.deepEqual(await h.run('customer.holdActivity',payload,retry),first)
  assert.equal((await h.db.list('orders')).length,1)
  await h.db.put('members',member.id,{...member,balance:0})
  const paid = await h.run('customer.payBalance',{id:first.id},{...buyer,now:activity.cutoffAt})
  assert.equal(paid.status,'confirmed')
  assert.equal((await h.db.get('orders',first.id)).received,0)
  await h.run('customer.cancelOrder',first,buyer)
  await assert.rejects(h.run('customer.holdActivity',payload,{...second,now:activity.cutoffAt}),/已关闭/)
})
test('最后一个报名名额超时重售后，迟到的微信回执不能恢复旧报名',async () => {
  const h = setup()
  await h.db.put('activities',activity.id,{...activity,cutoffAt:now+3600000})
  const payload = {id:activity.id,expectedDue:900}
  const old = await h.run('customer.holdActivity',payload,buyer)
  const pending = await h.db.get('orders',old.id)
  const beforeExpiry = ctx(h.db,pending.expiresAt-1)
  assert.equal(await canConfirm(beforeExpiry,pending),true)
  await h.run('customer.holdActivity',payload,{...second,now:pending.expiresAt})
  assert.equal(await canConfirm({...beforeExpiry,observedAt:pending.expiresAt+20},pending),false)
})
