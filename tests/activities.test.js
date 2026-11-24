'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {createHash} = require('node:crypto')
const {makeHarness} = require('./support')

const date = '2026-12-01'
const time = value => Date.parse(date + 'T' + value + ':00+08:00')
const now = time('09:00')
const desk = {id:'clerk',name:'前台',role:'desk',storeId:'a'}
const form = {kind:'group',title:'基础团课',date,start:'13:00',end:'14:00',courtId:'courtA',coachId:'coach',
  capacity:4,minPeople:2,fee:10000,cutoffTime:'12:30'}
const guest = {guestName:'周同学',method:'cash',received:10000,expectedDue:10000}
const member = {memberId:'m',method:'balance',expectedDue:9000}
const trial = {guestName:'散客',received:0,coachId:'coach',courtId:'courtA',date,start:'13:00',end:'14:00'}
function setup() {
  return makeHarness({
    courts:['a','b'].map(s=>({id:'court'+s.toUpperCase(),storeId:s,name:'一号场',number:'01',open:'08:00',close:'22:00'})),
    stores:[{id:'b',name:'B店'}],
    coaches:[{id:'coach',name:'陈教练',storeIds:['a','b']}],
    levels:[{id:'gold',name:'金卡',groupDiscount:90,openDiscount:80,advanceDays:15}],
    members:[{id:'m',name:'会员',number:'M01',balance:10000,levelId:'gold',expiresOn:date}]
  },{now})
}

test('各店独立建档和选课，本店手机号唯一，管理员只能编辑当前门店的档案', async () => {
  const h = setup()
  const manager = {actor:{id:'mgr',role:'manager',storeId:'a'}}
  const data = {name:'林教练',phone:'13800001001'}
  const west = {storeId:'b'}
  await assert.rejects(h.run('management.saveCoach', {name:data.name}), /手机号/)
  await assert.rejects(h.run('management.saveCoach', {...data, storeIds:['a','b']}), /当前门店/)
  await assert.rejects(h.run('management.saveCoach', data, {actor:desk}), /管理员/)
  const a = await h.run('management.saveCoach', data, manager)
  await assert.rejects(h.run('management.saveCoach', {...data, phone:'+86 13800001001'}), /本店已添加/)
  assert.ok(!(await h.run('activities.options', {}, west)).coaches.some(x => x.id === a.id))
  const b = await h.run('management.saveCoach', data, west)
  assert.notEqual(a.id, b.id)
  assert.equal(a.storeId, 'a')
  assert.equal(b.storeId, 'b')
  const course = {name:'基础课', coachIds:[a.id], totalHours:2, validDays:30}
  await assert.rejects(h.run('management.saveCourse', course, west), /当前门店/)
  await assert.rejects(h.run('management.saveCoach', {...data, id:a.id}, west), /当前门店/)
  await h.run('management.saveCoach', {...data, id:a.id, name:'林老师'}, manager)
  assert.equal((await h.db.get('coaches',b.id)).name, '林教练')
})

test('同手机号的两店档案并发排课只成功一次，取消后释放；同名异号可同时上课', async () => {
  const h = setup()
  const other = {storeId:'b'}
  const data = {name:'林教练',phone:'13800001001'}
  const a = await h.run('management.saveCoach', data)
  const b = await h.run('management.saveCoach', {...data, name:'林老师'}, other)
  const distinct = await h.run('management.saveCoach', {...data, phone:'13800001002'}, other)
  const group = {...form, coachId:a.id}
  const lesson = {...trial, courtId:'courtB', coachId:b.id}
  const attempts = await Promise.allSettled([h.run('activities.create', group), h.run('activities.createTrial', lesson, other)])
  assert.equal(attempts.filter(x => x.status === 'fulfilled').length, 1)
  assert.match(attempts.find(x => x.status === 'rejected').reason.message, /教练时段冲突/)
  if (attempts[1].status === 'fulfilled') {
    await h.run('activities.trialStatus', {id:attempts[1].value.id, status:'cancelled', reason:'调整'}, other)
  }
  const active = attempts[0].value || await h.run('activities.create', group)
  const localStaff = {actor:{id:'deskB', role:'desk', storeId:'b'}}
  assert.deepEqual(await h.run('activities.busy', {coachId:b.id, date}, localStaff), [{start:group.start,end:group.end}])
  assert.equal((await h.run('booking.calendar',{date},other)).courts[0].slots.find(s=>s.start===group.start).status,'free')
  const simultaneous = await h.run('activities.createTrial', {...lesson, coachId:distinct.id}, other)
  await h.run('activities.trialStatus', {id:simultaneous.id, status:'cancelled', reason:'调整'}, other)
  await h.run('activities.cancel', {id:active.id, reason:'调整'})
  assert.equal((await h.run('activities.createTrial', lesson, other)).coachId, b.id)
})

test('旧跨店档案拆分后，原课程、历史体验课和教练占用仍可查询、取消和释放', async () => {
  const h = setup()
  const other = {storeId:'b'}
  const b = (await h.run('activities.options', {}, other)).coaches[0]
  assert.notEqual(b.id, 'coach')
  const entry = {refId:'old', kind:'trial', title:'私教体验课', storeId:'b', start:'13:00', end:'14:00'}
  const id = createHash('sha256').update(JSON.stringify(['coach','coach',date])).digest('hex').slice(0,32)
  await h.db.put('resourceDays',id,{resource:'coach',resourceId:'coach',date,slots:{'13:00':entry,'13:30':entry},blocks:{}})
  await h.db.put('trials','old',{...trial,storeId:'b',courtId:'courtB',status:'scheduled'})
  await h.db.put('courses','old-course',{storeId:'b',coachIds:['coach']})
  const phone = '13800001003'
  await h.run('management.saveCoach',{id:b.id,name:'西馆陈教练',phone},other)
  assert.ok((await h.db.list('coaches')).every(coach => coach.storeId && !coach.storeIds))
  assert.equal((await h.run('management.config')).coaches[0].name,'陈教练')
  assert.deepEqual((await h.run('management.config',{},other)).courses[0].coachIds,[b.id])
  assert.equal((await h.run('activities.trialList',{date,coachId:b.id},other)).rows[0].id,'old')
  await assert.rejects(h.run('activities.create',form),/教练时段冲突/)
  await h.run('activities.trialStatus',{id:'old',status:'cancelled',reason:'调整'},other)
  assert.deepEqual((await h.db.get('resourceDays',id)).slots,{})
  assert.equal((await h.run('activities.create',form)).coachId,'coach')
})

test('门店停用时暂停活动和体验课新业务，启用后仍按原截止时间和场地占用办理', async () => {
  const h = setup()
  const a = await h.run('activities.create', form)
  const signup = {...guest, id:a.id}
  await h.run('activities.enroll', signup)
  await h.run('management.disableStore')
  assert.equal((await h.run('activities.options')).storeEnabled, false)
  const roster = await h.run('activities.roster', {id:a.id})
  assert.equal(roster.activity.accepting, false)
  assert.equal(roster.activity.needsDecision, false)
  assert.equal(roster.orders[0].status, 'confirmed')
  for (const [action, payload] of [['activities.enroll',signup], ['activities.quote',signup], ['activities.create',form], ['activities.createTrial',trial]]) {
    await assert.rejects(h.run(action, payload), /门店已停用/)
  }
  await h.run('management.enableStore')
  assert.equal((await h.run('activities.list',{date}))[0].accepting, true)
  assert.equal((await h.run('activities.list',{date},{now:time('12:30')}))[0].accepting, false)
  await assert.rejects(h.run('activities.createTrial', trial), /冲突/)
  assert.equal((await h.run('activities.enroll', signup)).status, 'confirmed')
})

test('团课、畅打按等级核价，赛事按人原价，余额与实际收款入账', async () => {
  const h = setup()
  for(const [i,kind,discount] of [[0,'group',90],[1,'open',80],[2,'event',100]]) {
    const a = await h.run('activities.create',{...form,kind,minPeople:0,start:(13+i)+':00',end:(14+i)+':00'})
    const quote = await h.run('activities.quote',{id:a.id,memberId:'m'})
    assert.equal(quote.discount,discount)
    assert.equal(quote.due,discount*100)
    assert.ok(quote.cancelAt)
    if(!i) {
      await assert.rejects(h.run('activities.enroll',{...member,id:a.id,expectedDue:9500}),/重新核价/)
      const o = await h.run('activities.enroll',{...member,id:a.id},{actor:desk})
      assert.equal(o.due,9000)
      assert.equal(o.customerName,'会员')
      assert.equal((await h.db.get('members','m')).balance,1000)
      await assert.rejects(h.run('activities.enroll',{...member,id:a.id}),/已报名/)
    }
  }
})

test('最后一席并发、顾客取消与重售、报名达截止即关闭、最低人数决定', async () => {
  const h=setup()
  const a=await h.run('activities.create',{...form,capacity:1,minPeople:1})
  const p = {...guest,id:a.id}
  const results = await Promise.allSettled([h.run('activities.enroll',p),h.run('activities.enroll',p)])
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1)
  const order = results.find(x=>x.status==='fulfilled').value
  await h.run('booking.cancel',{id:order.id,by:'customer'})
  const replacement=await h.run('activities.enroll',p)
  assert.notEqual(replacement.id,order.id)
  await h.run('booking.cancel',{id:replacement.id,by:'store',reason:'申请取消'})
  const deadline={now:time('12:30')}
  await assert.rejects(h.run('activities.enroll',p,deadline),/关闭/)
  let detail=await h.run('activities.roster',{id:a.id},deadline)
  assert.equal(detail.activity.needsDecision,true)
  assert.equal(detail.orders.filter(o=>o.status==='cancelled').length,2)
  await h.run('activities.proceed',{id:a.id},deadline)
  detail=await h.run('activities.roster',{id:a.id},deadline)
  assert.equal(detail.activity.needsDecision,false)
})

test('整场取消可分批续办；封场随取消保持；余额退一次，线下实退一次',async()=>{
  const h=setup()
  const a=await h.run('activities.create',{...form,capacity:8})
  await h.run('activities.enroll',{...member,id:a.id})
  for(let i=0;i<5;i++) await h.run('activities.enroll',{...guest,guestName:'散客'+i,id:a.id})
  const block = await h.run('booking.block',{courtId:'courtA',date,start:'12:30',end:'15:00',reason:'维修'})
  assert.equal(block.affected[0].id,a.id)
  const part=await h.run('activities.cancel',{id:a.id,reason:'场馆维修'})
  assert.ok(part.remaining && !part.done)
  await assert.rejects(h.run('activities.enroll',{...guest,id:a.id}),/已关闭/)
  assert.ok((await h.run('activities.cancel',{id:a.id})).done)
  assert.ok((await h.run('activities.cancel',{id:a.id})).done)
  const detail=await h.run('activities.roster',{id:a.id})
  assert.equal(detail.activity.status,'cancelled')
  assert.ok(detail.orders.every(o=>o.status==='cancelled'))
  assert.equal((await h.db.get('members','m')).balance,10000)
  const offline = detail.orders.find(o=>o.method==='offline')
  assert.equal(offline.refundStatus,'pending')
  await h.run('booking.refund',{id:offline.id})
  await h.run('booking.refund',{id:offline.id})
  assert.equal((await h.db.list('ledger',{kind:'refund'})).length,2)
  assert.equal((await h.run('booking.calendar',{date})).courts[0].slots.find(s=>s.start==='13:00').status,'blocked')
  assert.equal((await h.run('activities.busy',{date,coachId:'coach'})).length,0)
})

test('跨店教练冲突隐藏详情；散客体验不扣课，按日期/教练/状态核对到课', async()=>{
  const h=setup()
  const b=await h.run('activities.create',{...form,courtId:'courtB'},{storeId:'b'})
  assert.deepEqual(await h.run('activities.busy',{date,coachId:'coach'},{actor:desk}),[{start:'13:00',end:'14:00'}])
  await assert.rejects(h.run('activities.createTrial',trial,{actor:desk}),/教练时段冲突/)
  await assert.rejects(h.run('activities.roster',{id:b.id},{actor:desk}),/不在本店/)
  const earlier={...trial,start:'11:00',end:'11:30'}
  const t=await h.run('activities.createTrial',earlier,{actor:desk})
  assert.equal(t.guestPhone,'')
  assert.equal((await h.db.list('ledger',{refId:t.id}))[0].amount,0)
  const historical={...t,id:'completed-trial',start:'09:00',end:'09:30',status:'completed'}
  await h.db.put('trials',historical.id,historical)
  const result=await h.run('activities.trialList',{date,coachId:'coach',status:'completed'},{actor:desk})
  assert.equal(result.attended,1)
  assert.equal(result.arranged,1)
  assert.equal(result.rows[0].id,historical.id)
})

test('体验课开课后各后台岗位仍不能登记到课或缺席',async()=>{
  const h=setup()
  const t=await h.run('activities.createTrial',trial,{actor:desk})
  const before=await h.db.get('trials',t.id)
  for (const role of ['desk','manager','merchant']) {
    const actor={id:'employee-'+role,role,storeId:'a'}
    for (const status of ['completed','absent']) {
      await assert.rejects(h.run('activities.trialStatus',{id:t.id,status,coachId:t.coachId},
        {actor,now:time('13:05')}),/仅可由本次授课教练登记/)
    }
  }
  assert.deepEqual(await h.db.get('trials',t.id),before)
  assert.equal((await h.db.list('audit',{action:'activities.trialStatus'})).length,0)
})

test('收费体验课取消保留记录与实收、释放排期，线下实际退款重复登记只记一次',async()=>{
  const h=setup()
  const p={...trial,method:'cash',received:1200}
  const t=await h.run('activities.createTrial',p)
  await h.run('activities.trialStatus',{id:t.id,status:'cancelled',reason:'改期'},{actor:desk})
  const replacement=await h.run('activities.createTrial',p)
  assert.notEqual(replacement.id,t.id)
  let rows=await h.db.list('ledger',{refId:t.id})
  assert.deepEqual(rows.map(r=>r.kind),['offline'])
  await Promise.all([h.run('activities.refundTrial',{id:t.id}),h.run('activities.refundTrial',{id:t.id})])
  rows=await h.db.list('ledger',{refId:t.id})
  assert.equal(rows.filter(r=>r.kind==='refund').length,1)
  assert.equal(rows.find(r=>r.kind==='refund').amount,1200)
})

test('前台可代报名和安排体验课，不能发布或取消整场、不能访问他店名单',async()=>{
  const h=setup()
  await assert.rejects(h.run('activities.create',form,{actor:desk}),/管理员/)
  const a=await h.run('activities.create',form)
  await h.run('activities.enroll',{...guest,id:a.id},{actor:desk})
  await assert.rejects(h.run('activities.cancel',{id:a.id,reason:'停场'},{actor:desk}),/管理员/)
  await assert.rejects(h.run('activities.roster',{id:a.id},{storeId:'b'}),/不在本店/)
})
