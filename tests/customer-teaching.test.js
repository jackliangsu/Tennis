const test = require('node:test')
const assert = require('node:assert/strict')
const {makeHarness} = require('./support')

const now = Date.parse('2027-01-01T08:00:00+08:00')
const date = '2027-01-02'
function fixture() {
  const coachMember = {id:'teacher', number:'M13', name:'林教练', openid:'wx-teacher'}
  const student = {id:'student', number:'M38', name:'学员林', openid:'wx-student'}
  const coach = {id:'coachA', storeId:'a', name:'林', phone:'13800000000', enabled:true}
  const course = {id:'one', storeId:'a', memberId:'student', coachIds:['coachA'], name:'私教课',
    startsOn:date, expiresOn:'2027-02-01', remainingHours:1, revoked:false}
  const h = makeHarness({
    stores:[{id:'a',name:'A店'}, {id:'b',name:'B店'}],
    members:[coachMember, student, {id:'demo',number:'M42',name:'样例会员'}],
    coaches:[coach, {...coach, id:'coachB', storeId:'b'}, {...coach,id:'other',phone:'13800000011', memberId:'student'}],
    courts:['a', 'b'].map(storeId => ({id:'court'+storeId,storeId,name:'中心场',number:'01',open:'08:00',close:'22:00'})),
    holdings:[course, {...course, id:'later',expiresOn:'2027-03-01'}, {...course,id:'another',memberId:'demo',coachIds:['other']}]
  }, {now})
  const teach = (action,p={},opts={}) => h.run('customer.'+action, p, {actor:{id:'wx-teacher'},...opts})
  const bind = (opts={}) => h.run('management.bindCoach', {id:'coachA',number:'M13'}, opts)
  return {...h, teach, bind}
}
const plan = {date, start:'09:00', end:'10:00', courtId:'courta', memberId:'student'}

test('teaching rights require an explicit admin binding to a registered account in each store', async () => {
  const h = fixture()
  assert.deepEqual(await h.teach('teachingStores'), [])
  await assert.rejects(h.teach('teachingDay', {date, memberId:'student',coachId:'other'}), /授权/)
  await assert.rejects(h.bind({actor:{id:'desk',role:'desk'}}), /管理员/)
  await assert.rejects(h.run('management.bindCoach', {id:'coachA',number:'M42'}), /微信注册/)
  await h.bind()
  assert.deepEqual((await h.teach('teachingStores')).map(s => s.id), ['a'])
  await assert.rejects(h.teach('teachingDay',{date},{storeId:'b'}), /授权/)
  await h.run('management.bindCoach', {id:'coachB',number:'M13'}, {storeId:'b'})
  assert.deepEqual((await h.teach('teachingStores')).map(s => s.id), ['a','b'])
  await h.run('management.bindCoach', {id:'coachA',remove:true})
  await assert.rejects(h.teach('teachingDay', {date}), /授权/)
  assert.deepEqual((await h.teach('teachingStores')).map(s => s.id), ['b'])
})

test('lesson booking selects one eligible holding, validates the entire slot and refunds to the amended original holding once', async () => {
  const h = fixture()
  await h.bind()
  await assert.rejects(h.teach('scheduleLesson', {...plan,date:'2027-01-01'}), /适用/)
  await assert.rejects(h.teach('scheduleLesson', {...plan,end:'11:00'}), /适用/)
  await assert.rejects(h.teach('scheduleLesson', {...plan,holdingId:'another'}), /适用/)
  const {id} = await h.teach('scheduleLesson', plan)
  assert.equal((await h.db.get('lessons',id)).holdingId, 'one')
  assert.equal((await h.db.get('holdings','one')).remainingHours, 0)
  assert.equal((await h.db.get('holdings','later')).remainingHours, 1)
  await assert.rejects(h.teach('scheduleLesson', {...plan,holdingId:'later',start:'08:30',end:'09:30'}), /冲突/)
  assert.equal((await h.db.get('holdings','later')).remainingHours, 1)
  await assert.rejects(h.teach('cancelLesson', {id}, {actor:{id:'wx-student'}}), /本人/)
  const day = await h.teach('teachingDay',{date})
  assert.deepEqual(day.schedule.map(s => s.id), [id])
  assert.deepEqual(day.students.map(s => s.id), ['student'])
  assert.equal(day.courts[0].free.includes('09:30'),false)
  await h.run('management.adjustHolding',{holdingId:'one',expiresOn:'2027-04-01',note:'延长'})
  await h.run('management.disableCoach',{id:'coachA'})
  await assert.rejects(h.teach('scheduleLesson',{...plan,start:'10:00',end:'10:30'}), /停用/)
  await h.teach('cancelLesson', {id})
  await h.teach('cancelLesson', {id})
  const original = await h.db.get('holdings','one')
  assert.deepEqual([original.remainingHours,original.expiresOn], [1,'2027-04-01'])
  assert.equal((await h.db.list('changes',{business:'lessonCancel'})).length, 1)
  assert.equal((await h.teach('teachingDay',{date})).courts[0].free.includes('09:30'),true)
})

test('coach phone conflicts across stores with only time exposed and roll back the course debit', async () => {
  const h = fixture()
  await h.bind()
  await h.run('activities.create',{kind:'group',title:'外店成人班', date, start:'09:30',end:'11:00',
    fee:1000,capacity:6,courtId:'courtb',coachId:'coachB'}, {storeId:'b'})
  await assert.rejects(h.teach('scheduleLesson', plan), /教练时段冲突/)
  assert.deepEqual(await h.db.list('lessons'), [])
  assert.equal((await h.db.get('holdings','one')).remainingHours, 1)
  const {otherBusy, courts} = await h.teach('teachingDay',{date})
  assert.deepEqual(otherBusy,[{start:'09:30',end:'11:00'}])
  assert.equal(courts[0].free.includes('09:30'),false)
  await h.teach('scheduleLesson',{...plan, start:'08:30',end:'09:00',holdingId:'later'})
  assert.equal((await h.db.get('holdings','later')).remainingHours, 0.5)
})

test('only the assigned teacher can mark attendance once after the trial starts, including when disabled', async () => {
  const h = fixture()
  await h.bind()
  const {id} = await h.run('activities.createTrial', {...plan, coachId:'coachA', guestName:'陈女士', received:0})
  const attendance = {id, status:'completed'}
  await assert.rejects(h.teach('attendTrial',attendance), /开课后/)
  const after = {now:Date.parse(date+'T09:02:00+08:00')}
  await assert.rejects(h.teach('attendTrial',attendance,{...after,actor:{id:'wx-student'}}), /本人/)
  await h.run('management.disableCoach',{id:'coachA'})
  await h.teach('attendTrial',attendance,after)
  await assert.rejects(h.teach('attendTrial',{id,status:'absent'},after), /已办理/)
  const trial = await h.db.get('trials',id)
  assert.deepEqual([trial.status,trial.updatedAt,trial.updatedBy,trial.attendanceCoachId],['completed',after.now,'wx-teacher','coachA'])
  assert.equal((await h.run('activities.trialList',{date})).attended, 1)
})
