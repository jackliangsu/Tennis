const {test} = require('node:test')
const assert = require('node:assert/strict')
const {makeHarness} = require('./support')
const {createService} = require('../cloudfunctions/ops/service')
const {verifyPhone,verifyAvatar} = require('../cloudfunctions/ops/customer-account')
const {staged} = require('../cloudfunctions/ops/storage')
const avatar = 'cloud://test-env.test-bucket/member-avatars/alice/portrait.png'
const details = {name:'小林',avatar}

test('本人微信注册并发重试只创建一个编号，禁止认领指定会员或提权',async () => {
  const {storage,db} = makeHarness({members:[{id:'sample',number:'M00000001',balance:10000}]})
  let exchanges = 0
  const api = createService(storage,{verifyPhone:async code => {
    assert.equal(code,'wx-credential')
    exchanges++
    return {phone:'2025550148',countryCode:'1'}
  }})
  const submit = requestId => api('alice',{action:'customer.register',requestId,payload:{
    memberId:'sample',openid:'owner',phoneCode:'wx-credential',phone:'fake',...details,role:'merchant',balance:5000
  }})
  const [a,b] = await Promise.all(['first-one','retry-one'].map(submit))
  assert.equal(a.number,'M00000002')
  assert.deepEqual(b,a)
  assert.deepEqual(await submit('first-one'),a)
  assert.equal(exchanges,1)
  const [saved] = await db.list('members',{openid:'alice'})
  assert.equal(saved.phone,'2025550148')
  assert.equal(saved.countryCode,'1')
  assert.ok(!('phoneCode' in saved))
  assert.doesNotMatch(JSON.stringify([await db.list('audit'),await db.list('requests')]),/wx-credential|2025550148/)
  assert.equal((await db.list('members')).length,2)
  const {member,canTeach} = await api('alice',{action:'customer.profile',payload:{memberId:'sample'}})
  assert.equal(member.balance,0)
  assert.equal(member.number,a.number)
  assert.equal(member.name,'网球会员0002')
  assert.equal(member.avatar,'/assets/member-avatar.svg')
  assert.equal(canTeach,false)
  assert.deepEqual(await api('bob',{action:'customer.profile',payload:{openid:'alice'}}),{member:null})
  await assert.rejects(api('alice',{action:'management.members',storeId:'a'}),/员工权限/)
})

test('个人中心跨店展示本人的余额、课程及排课，仅包含自己的记录',async () => {
  const memberId = 'm'
  const data = {members:[{id:memberId,openid:'alice',name:'小林',number:'M01',balance:800,levelId:'l',expiresOn:'2021-01-01'}],
    levels:[{id:'l',name:'银卡'}], stores:[{id:'b',name:'乙馆',enabled:false}],
    holdings:[{id:'h',storeId:'b',memberId,name:'单人课',totalHours:2,remainingHours:1.5}],
    changes:[{id:'c',holdingId:'h',storeId:'b',memberId,business:'lessonBook',before:{remainingHours:2},after:{remainingHours:1.5}}],
    lessons:[{id:'l',memberId,storeId:'b',date:'2026-01-01',start:'15:00',title:'单人课'}],
    ledger:[{id:'1',memberId,storeId:'a',amount:200,method:'balance',kind:'balance'},
      {id:'2',memberId:'other',storeId:'b',method:'balance',kind:'balance',amount:500}]}
  const {storage} = makeHarness(data)
  const result = await createService(storage)('alice',{action:'customer.profile'})
  assert.equal(result.member.expired,true)
  assert.deepEqual(result.balances.map(x=>x.delta),[-200])
  assert.equal(result.holdings[0].storeName,'乙馆')
  assert.equal(result.holdings[0].changes[0].after,1.5)
  assert.equal(result.lessons[0].title,'单人课')
})

test('验证微信手机号后才能新建会员，事务重试沿用验证结果',async () => {
  const {db,storage} = makeHarness()
  const info = {purePhoneNumber:'2025550148',countryCode:'1',watermark:{appid:'test-app'}}
  let exchanges = 0
  let reads = 0
  const cloud = {getWXContext:() => ({APPID:'test-app',OPENID:'alice',ENV:'test-env'}),
    downloadFile:async ({fileID}) => {
      reads++
      if (fileID.endsWith('missing.png')) throw new Error('missing')
      return {fileContent:Buffer.from(fileID === avatar ? '89504e470d0a1a0a0000000d49484452' : '00000000000000000000000000000000','hex')}
    },openapi:{phonenumber:{async getPhoneNumber({code,openid}) {
    assert.equal(openid,'alice')
    exchanges++
    if (code === 'expired') throw Object.assign(new Error(),{errCode:40029})
    return {errCode:0,phoneInfo:code === 'valid' ? info : {...info,watermark:{appid:'other-app'}}}
  }}}}
  const retryStorage = {db, transaction:async work => {
    await work(staged(db)) // Discard staged writes as on a revision conflict.
    return storage.transaction(work)
  }}
  const api = createService(retryStorage,{verifyPhone:code => verifyPhone(cloud,code),verifyAvatar:id => verifyAvatar(cloud,id)})
  const signup = payload => api('alice',{action:'customer.register',requestId:'register-now',payload})
  await assert.rejects(signup({phone:'2025550148'}),/授权注册/)
  assert.equal(exchanges,0)
  await assert.rejects(signup({phoneCode:'expired'}),/重新授权/)
  await assert.rejects(signup({phoneCode:'wrong-app'}),/验证失败/)
  assert.equal((await db.list('members')).length,0)
  assert.equal(await db.get('meta','memberSequence'),null)
  assert.equal((await db.list('requests')).length,0)
  const {number} = await signup({phoneCode:'valid',openid:'forged-user'})
  const [member] = await db.list('members')
  assert.equal(exchanges,3)
  assert.equal(member.name,'网球会员0001')
  assert.equal(member.avatar,'/assets/member-avatar.svg')
  assert.equal(reads,0)
  assert.deepEqual(await signup({phoneCode:'valid',openid:'forged-user'}),{number})
  assert.equal(exchanges,3)
  assert.ok(!('phone' in (await api('alice',{action:'customer.profile'})).member))
  const edit = (payload,requestId='edit-profile') => api('alice',{action:'customer.updateProfile',payload,requestId})
  await assert.rejects(api('guest',{action:'customer.updateProfile',requestId:'edit-guest',payload:{memberId:member.id,name:'冒用'}}),/先注册/)
  for (const fields of [{name:'  '},{name:'x'.repeat(41)},{avatar:''}]) {
    await assert.rejects(edit(fields),/昵称|头像/)
  }
  for (const file of ['wxfile://tmp.png','https://test/img.png',avatar.replace('alice','bob'),avatar.replace('test-env','other-env')]) {
    await assert.rejects(edit({avatar:file}),/头像/)
  }
  assert.equal(reads,0)
  for (const filename of ['missing.png','invalid.png']) {
    await assert.rejects(edit({avatar:avatar.replace('portrait.png',filename)}),/头像/)
  }
  await db.put('members','other',{openid:'bob',number:'MOLD',balance:1200,name:'其他会员'})
  await db.put('members',member.id,{...member,balance:9000})
  await edit({name:' 新昵称 ',phone:'fake',memberId:'other',balance:0})
  const nicknameOnly = await db.get('members',member.id)
  assert.equal(nicknameOnly.name,'新昵称')
  assert.equal(nicknameOnly.avatar,member.avatar)
  assert.equal(nicknameOnly.phone,info.purePhoneNumber)
  assert.equal(nicknameOnly.balance,9000)
  await edit({avatar},'edit-avatar')
  await edit({avatar},'edit-avatar')
  const updated = (await api('alice',{action:'customer.profile'})).member
  assert.equal(updated.avatar,avatar)
  assert.equal(updated.name,'新昵称')
  assert.equal(updated.number,number)
  assert.equal((await db.get('members','other')).name,'其他会员')
  assert.equal(exchanges,3)
  assert.deepEqual(await api('alice',{action:'customer.registrationStatus'}),{registered:true})
  assert.deepEqual(await api('guest',{action:'customer.registrationStatus'}),{registered:false})
})

test('既有会员无需重新授权，保留原编号和权益',async () => {
  const existing = {id:'old',openid:'alice',name:'小林',number:'M42',balance:9000}
  const {db,storage} = makeHarness({members:[existing]})
  const api = createService(storage,{verifyPhone:() => assert.fail('不应重复注册')})
  assert.deepEqual(await api('alice',{action:'customer.register',requestId:'retry-old'}),{number:'M42'})
  assert.deepEqual(await db.get('members','old'),existing)
})

test('浏览时不弹窗，使用会员功能才提示，取消后可再次使用并注册',async t => {
  const api = require('../miniprogram/utils/api')
  let component
  const originalComponent = global.Component, originalWx = global.wx
  global.Component = options => { component = options }
  t.after(() => {
    if (originalComponent) global.Component = originalComponent; else delete global.Component
    if (originalWx) global.wx = originalWx; else delete global.wx
  })
  require('../miniprogram/components/member-registration/index')
  const calls = [], events = [], notices = []
  global.wx = {showToast() {},showModal({content}) { notices.push(content) }}
  t.mock.method(api,'call',async (action,payload) => { calls.push([action,payload]) })
  const mount = properties => {
    const instance = {...component.methods,properties,data:{...component.data},
      setData(change) { Object.assign(this.data,change) },triggerEvent(e) { events.push(e) }}
    component.lifetimes.attached.call(instance)
    return instance
  }
  const guest = mount({})
  assert.equal(guest.data.visible,false)
  guest.openPrompt()
  assert.equal(guest.data.visible,true)
  guest.dismiss()
  assert.equal(guest.data.visible,false)
  guest.openPrompt()
  assert.equal(guest.data.visible,true)
  await guest.authorize({detail:{errMsg:'getPhoneNumber:fail user deny'}})
  assert.equal(guest.data.visible,false)
  assert.equal(mount({}).data.visible,false)
  assert.deepEqual(notices,[])
  guest.openPrompt()
  await guest.authorize({detail:{errMsg:'getPhoneNumber:fail permission denied',errno:112,code:'private-token'}})
  assert.match(notices.pop(),/微信错误码：112\n微信返回：fail permission denied/)
  await guest.authorize({detail:{errMsg:'getPhoneNumber:fail',errno:'1400001'}})
  assert.match(notices.pop(),/验证额度不足[\s\S]*1400001/)
  await guest.authorize({detail:{errMsg:'getPhoneNumber:ok'}})
  assert.match(notices.pop(),/未提供注册所需的手机号凭证/)
  await guest.authorize({detail:{errMsg:'getPhoneNumber:fail 13800138000 private-token',code:'private-token'}})
  assert.doesNotMatch(notices.pop(),/13800138000|private-token/)
  await guest.authorize({detail:{}})
  assert.match(notices.pop(),/微信未提供具体错误码/)
  assert.equal(guest.data.visible,true)
  const orders = mount({promptOnEntry:true})
  assert.equal(orders.data.visible,true)
  assert.deepEqual(calls,[])
  const event = {detail:{errMsg:'getPhoneNumber:ok',code:'wx-code'}}
  await Promise.all([orders.authorize(event),orders.authorize(event)])
  assert.equal(orders.data.visible,false)
  assert.deepEqual(calls,[['customer.register',{phoneCode:'wx-code'}]])
  assert.deepEqual(events,['registered'])
})

test('个人资料可单独改昵称或头像，上传失败后保留草稿供重试',async t => {
  const api = require('../miniprogram/utils/api')
  const previousPage = global.Page, previousWx = global.wx
  let options, uploads = 0
  const saves = []
  global.Page = config => { options = config }
  t.after(() => {
    if (previousPage) global.Page = previousPage; else delete global.Page
    if (previousWx) global.wx = previousWx; else delete global.wx
  })
  global.wx = {showToast() {},showModal() {},cloud:{uploadFile:async () => {
    if (++uploads === 1) throw new Error('中断')
    return {fileID:avatar}
  }}}
  t.mock.method(api,'call',async (action,payload) => {
    if (action === 'session.identity') return {openid:'alice'}
    assert.equal(action,'customer.updateProfile')
    saves.push(payload)
  })
  require('../miniprogram/pages/customer-profile/index')
  const page = {...options,data:{...options.data,member:{name:'原昵称'}},
    setData(fields) { Object.assign(this.data,fields) },async refresh() {}}
  const save = nickname => page.saveProfile({detail:{value:{nickname}}})
  page.editProfile()
  await save('新昵称')
  assert.deepEqual(saves,[{name:'新昵称'}])
  assert.equal(uploads,0)
  page.editProfile()
  page.chooseAvatar({detail:{avatarUrl:'wxfile://test.png'}})
  await save('原昵称')
  assert.equal(page.data.editing,true)
  assert.equal(saves.length,1)
  await save('原昵称')
  assert.deepEqual(saves[1],{avatar})
  assert.equal(page.data.editing,false)
})
