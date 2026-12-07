const test = require('node:test')
const assert = require('node:assert/strict')
const {makeHarness} = require('./support')
const api = require('../miniprogram/utils/api')

const now = Date.parse('2027-01-01T08:00:00+08:00')
const actor = role => ({id:role,name:role,role,storeId:'a'})
const manager = {actor:actor('manager')}
const desk = {actor:actor('desk')}
const west = {storeId:'b'}
const image = (name,store = 'a') => 'cloud://env.bucket/home-content/'+store+'/'+name+'.jpg'
const contactDefaults = {title:'',description:'订场咨询 · 活动报名\n课程咨询 · 改期取消',hint:'',phone:'',wechat:'',qr:''}
const savedArticle = {title:'冬日畅打',category:'赛事回顾',cover:'',blocks:[{type:'text',value:'正文'},{type:'image',value:image('photo')}]}
function harness() {
  const base = {kind:'open',title:'新手畅打',storeId:'a',date:'2027-01-02',start:'12:00',cutoffAt:now+3600000,capacity:1,status:'open'}
  const h = makeHarness({
    stores:[{id:'a',name:'东馆',address:'东路 1 号'},{id:'b',name:'西馆'}],
    activities:[{...base,id:'a1'}, {...base,id:'held'}, {...base,id:'closed',cutoffAt:now},
      {...base,id:'cancelled',status:'cancelled'}, {...base,id:'other',storeId:'b'}],
    orders:[{id:'reservation',storeId:'a',date:base.date,activityId:'held',status:'pending'}],
    coaches:[{id:'coach',storeId:'a',name:'林教练',phone:'13800000001'}]
  },{now})
  return {...h,read:(section,options) => h.run('home.read',{section},options),
    save:(section,version,value,options) => h.run('home.save',{section,version,value},options)}
}
test('首页运营读取、保存和文章详情按岗位及绑定门店校验',async () => {
  const h = harness()
  for (const [action,payload] of [['home.read',{section:'banners'}],['home.article',{id:'guess'}],['home.save',{section:'contact',value:{},version:0}]]) {
    await assert.rejects(h.run(action,payload,desk),/管理员/)
    await assert.rejects(h.run(action,payload,{...manager,storeId:'b'}),/没有此门店/)
  }
  assert.deepEqual(await h.read('guide',manager),{storeId:'a',address:'东路 1 号',navigationPoint:null,version:0,value:{}})
  await assert.rejects(h.read('team',manager),/教练管理/)
  await assert.rejects(h.save('team',0,[],manager),/教练管理/)
  await h.save('contact',0,{wechat:'west'},west)
  assert.deepEqual((await h.read('contact',manager)).value,contactDefaults)
})
test('轮播只能保存无跳转、可报名本店场次、本店已保存文章',async () => {
  const h = harness()
  const {id} = await h.save('articles',0,savedArticle)
  const banner = target => ({target,image:image('banner')})
  const rows = [{...banner('none'),targetId:id},{...banner('activity'),targetId:'a1'},{...banner('article'),targetId:id}]
  await h.save('banners',0,rows)
  const cfg = await h.read('banners')
  assert.deepEqual(cfg.activities.filter(a=>a.bookable).map(a=>a.name),['畅打 · 新手畅打 · 2027-01-02 · 12:00'])
  assert.deepEqual(cfg.value.map(b=>b.targetId),['','a1',id])
  assert.equal(cfg.value[2].targetName,savedArticle.title)
  await assert.rejects(h.save('banners',1,[banner('guide')]),/跳转目标/)
  await assert.rejects(h.save('banners',1,[banner('activity')]),/请选择场次/)
  await assert.rejects(h.save('banners',1,[banner('article')]),/请选择文章/)
  for (const targetId of ['cancelled','closed','held','other']) {
    await assert.rejects(h.save('banners',1,[{...banner('activity'),targetId}]),/本店|满员/)
  }
  await assert.rejects(h.save('banners',0,[{...banner('article'),image:image('b','b'),targetId:id}],west),/本店/)
  await assert.rejects(h.save('banners',1,[{...banner('none'),image:image('b','b')}]),/本店图片/)
  await h.save('banners',1,[{...cfg.value[1],target:'none'}])
  assert.equal((await h.read('banners')).value[0].targetId,'')
})
test('四个模块独立读写，文章保留首次保存时间及段落顺序，移除后不可再引用', async () => {
  const h = harness()
  const a = await h.save('articles',0,savedArticle)
  await h.save('banners',0,[])
  await h.save('guide',0,{facilities:'饮水点和储物柜'})
  await h.save('contact',0,{qr:image('qr')})
  const {value} = await h.run('home.article',{id:a.id})
  const updated = {...value,title:'新标题',blocks:[...value.blocks].reverse(),activityId:'a1'}
  await h.run('home.save',{section:'articles',id:a.id,version:1,value:updated},{now:now+1000})
  const edit = await h.run('home.article',{id:a.id})
  assert.deepEqual(edit.value.blocks,updated.blocks)
  assert.equal(edit.value.activityLabel,'畅打 · 新手畅打 · 2027-01-02 · 12:00')
  assert.equal((await h.read('banners')).articles[0].name,'新标题')
  assert.equal((await h.read('articles')).value[0].createdAt,now)
  await assert.rejects(h.run('home.article',{id:a.id},west),/本店/)
  await h.run('home.save',{section:'articles',version:2,id:a.id,remove:true})
  await assert.rejects(h.save('banners',1,[{image:image('banner'),target:'article',targetId:a.id}]),/本店/)
  assert.equal((await h.read('guide')).value.facilities,'饮水点和储物柜')
  await h.save('contact',1,{})
  assert.deepEqual((await h.read('contact')).value,contactDefaults)
})
test('到店指南引用当前门店地址，营业时间、电话和配套设施兼容旧数据',async () => {
  const h = harness()
  const value = {hours:'每日 07:00–22:00',phone:'021-0000-0101',facilities:'更衣室'}
  const {id} = await h.save('guide',0,value,manager)
  const row = await h.db.get('settings',id)
  const legacy = {...value,address:'旧指南中的地址',latitude:'91',longitude:'120',transport:'步行',entrance:'东门',rain:'顺延',rental:'借拍',photos:[image('venue')]}
  await h.db.put('settings',id,{...row,value:legacy})
  const loaded = await h.read('guide',manager)
  assert.deepEqual(loaded,{storeId:'a',address:'东路 1 号',navigationPoint:null,version:1,value})
  await h.save('guide',loaded.version,{...legacy,facilities:'淋浴和储物柜'},manager)
  assert.deepEqual((await h.db.get('settings',id)).value,{...value,facilities:'淋浴和储物柜'})
  const store = await h.db.get('stores','a')
  await h.db.put('stores','a',{...store,address:'东路 8 号'})
  assert.equal((await h.read('guide',manager)).address,'东路 8 号')
  assert.equal((await h.read('guide',west)).address,'')
})

test('指南原子保存地址与选点，沿用既有位置，顾客选店与导航读取同一条门店记录',async () => {
  const h = harness()
  const point = {latitude:31.12,longitude:121.43}
  const save = (version,fields,options=manager) => h.run('home.save',{section:'guide',version,value:{hours:'08:00'},...fields},options)
  const home = () => h.run('customer.home',{preferredStoreId:'a'})
  for (const opts of [desk,{...manager,storeId:'b'}]) await assert.rejects(save(0,{address:'东路',navigationPoint:point},opts),/权限/)
  await save(0,{address:' 东路 2 号 ',navigationPoint:{...point,privateField:true}})
  const {stores,store} = await home()
  assert.deepEqual(stores.find(s=>s.id==='a'),store)
  assert.deepEqual([store.address,store.navigationPoint],['东路 2 号',point])
  await save(1,{})
  const before = await h.read('guide',manager)
  assert.deepEqual(before.navigationPoint,point)
  await assert.rejects(save(1,{address:'旧表地址',navigationPoint:null}),/重新载入/)
  for (const address of ['', ' ', '长'.repeat(201)]) await assert.rejects(save(2,{address}),/门店地址/)
  for (const invalid of [{latitude:'',longitude:121},{latitude:91,longitude:120},{latitude:30,longitude:-181},{latitude:0,longitude:0}]) {
    await assert.rejects(save(2,{address:'西路',navigationPoint:invalid}),/重新选择/)
  }
  assert.deepEqual(await h.read('guide',manager),before)
  await save(2,{address:'东路 3 号'})
  assert.equal((await home()).store.navigationPoint,undefined)
  await save(3,{navigationPoint:point})
  await save(4,{navigationPoint:null})
  assert.equal((await h.read('guide',manager)).navigationPoint,null)
  assert.equal((await h.read('guide',west)).address,'')
})

test('管理员按店保存客服文案和手机号，旧编辑器保留新字段，仅有文案时隐藏卡片',async () => {
  const h = harness()
  const value = {title:'滨江客服',description:'预约订场\n课程咨询',hint:'致电安排看场',phone:'13800000001',wechat:'',qr:''}
  const home = async id => (await h.run('customer.home',{preferredStoreId:id})).content.contact
  await assert.rejects(h.save('contact',0,value,desk),/管理员/)
  await assert.rejects(h.save('contact',0,value,{...manager,storeId:'b'}),/本店|门店/)
  await h.save('contact',0,value,manager)
  assert.deepEqual((await h.read('contact',manager)).value,value)
  assert.deepEqual(await home('a'),value)
  assert.equal(await home('b'),null)
  for (const fields of [{phone:'12345'},{title:'字'.repeat(61)},{hint:'字'.repeat(201)},{description:'字'.repeat(201)}]) {
    await assert.rejects(h.save('contact',1,{...value,...fields},manager),/手机号|长度/)
  }
  await h.save('contact',1,{wechat:'EastClub'},manager)
  assert.deepEqual(await home('a'),{...value,wechat:'EastClub'})
  await h.save('contact',2,{...value,title:'',description:'',hint:''},manager)
  const phoneOnly = await home('a')
  assert.equal(phoneOnly.title,'联系客服')
  assert.equal(phoneOnly.description,'')
  assert.equal(phoneOnly.hint,'点击下方手机号，联系门店客服。')
  await h.save('contact',3,{...value,phone:''},manager)
  assert.equal(await home('a'),null)
})

test('并发保存拒绝过期版本，网络重试只记录一次，门店日志可追溯', async () => {
  const h = harness()
  const opts = {...manager,requestId:'home-retry-0001'}
  const initial = await h.save('contact',0,{wechat:'first'},opts)
  assert.deepEqual(await h.save('contact',0,{wechat:'first'},opts),initial)
  const outcomes = await Promise.allSettled(['one','two'].map(wechat=>h.save('contact',1,{wechat},manager)))
  assert.equal(outcomes.filter(r=>r.status === 'fulfilled').length,1)
  assert.match(outcomes.find(r=>r.status === 'rejected').reason.message,/重新载入/)
  assert.equal((await h.read('contact')).version,2)
  const logs = await h.db.list('audit',{action:'home.save'})
  assert.equal(logs.length,2)
  assert.ok(logs.every(l=>l.storeId === 'a' && l.scope === 'store' && l.actorId === 'manager'))
})
let definition
global.Page = p => {definition=p}
require('../miniprogram/pages/home-settings/index')
delete global.Page
function page(def = definition, query) {
  const p = {...def,data:structuredClone(def.data),setData(changes){
    for (const [path,value] of Object.entries(changes)) {
      const keys = path.replace(/\[(\d+)\]/g,'.$1').split('.')
      const key = keys.pop()
      keys.reduce((parent,k)=>parent[k],this.data)[key]=value
    }
  }}
  p.onLoad(query)
  return p
}
const event = (dataset,value) => ({currentTarget:{dataset},detail:{value}})
test('指南表单支持选点、改址清点和保存，切店后忽略旧选点结果',async t => {
  const h = harness()
  let session = {actor:actor('merchant'),storeId:'a'}
  t.mock.method(api,'session',()=>session)
  t.mock.method(api,'open',async()=>session)
  t.mock.method(api,'call',(action,p,options)=>h.run(action,p,options))
  let picker
  global.wx = {chooseLocation(opts){picker=opts},showToast(){}}
  t.after(()=>{delete global.wx})
  const p = page()
  await p.onShow()
  await p.changeTab(event({id:'guide'}))
  const picking = p.chooseStorePoint()
  picker.success({latitude:31,longitude:120,address:'地图地址'})
  await picking
  assert.equal(p.data.address,'东路 1 号')
  await p.save()
  assert.deepEqual(p.data.navigationPoint,{latitude:31,longitude:120})
  p.changeAddress(event({},'东路 8 号'))
  assert.equal(p.data.navigationPoint,null)
  await p.save()
  const beforeSwitch = p.chooseStorePoint()
  session = {...session,storeId:'b'}
  await p.onShow()
  picker.success({latitude:30,longitude:120,address:'旧门店地址'})
  await beforeSwitch
  await p.changeTab(event({id:'guide'}))
  assert.equal(p.data.address,'')
  const firstPoint = p.chooseStorePoint()
  picker.success({latitude:32,longitude:119,address:'西路 2 号'})
  await firstPoint
  assert.equal(p.data.address,'西路 2 号')
  p.clearStorePoint()
  await p.save()
  assert.equal((await h.read('guide',west)).address,'西路 2 号')
  assert.equal((await h.read('guide',manager)).address,'东路 8 号')
})

test('编辑页选择三种目标，图片上传成功后保存失败可复用上传结果，切店清除旧数据',async t => {
  const h = harness()
  await h.save('articles',0,savedArticle)
  let session = {actor:actor('merchant'),storeId:'a'}
  t.mock.method(api,'session',()=>session)
  t.mock.method(api,'open',async()=>session)
  let failWrite = true, failUpload = true, uploads = 0
  t.mock.method(api,'call',async (action,p,options)=>{
    if (action === 'home.save' && failWrite) {failWrite=false;throw new Error('连接中断')}
    return h.run(action,p,options)
  })
  global.wx = {showToast(){},chooseImage({success}){success({tempFilePaths:['/tmp/test.jpg']})},
    cloud:{async uploadFile({cloudPath}){uploads++;if(failUpload){failUpload=false;throw new Error('上传中断')}return {fileID:'cloud://env.bucket/'+cloudPath}}}}
  t.after(()=>{delete global.wx})
  const p=page()
  await p.onShow()
  assert.deepEqual(p.data.tabs.map(t=>t.id),['banners','articles','guide','contact'])
  assert.deepEqual(p.data.targets.map(t=>t.name),['无跳转','活动场次','场馆动态'])
  p.addBanner()
  await p.picture(event({path:'form.rows[0].image'}))
  p.selectTarget(event({i:0},2))
  await p.save()
  assert.equal(p.data.error,'请选择文章')
  p.selectLink(event({i:0},1))
  p.selectTarget(event({i:0},1))
  assert.equal(p.data.form.rows[0].targetId,'')
  await p.save()
  assert.equal(p.data.error,'请选择场次')
  p.selectLink(event({i:0},1))
  await p.save()
  assert.equal(p.data.error,'上传中断')
  await p.save()
  assert.equal(p.data.error,'连接中断')
  await p.save()
  assert.equal(uploads,2)
  assert.equal(p.data.version,1)
  assert.equal(p.data.form.rows[0].targetId,'a1')
  p.selectTarget(event({i:0},0))
  await p.save()
  assert.equal((await h.read('banners')).value[0].targetId,'')
  session={...session,storeId:'b'}
  await p.onShow()
  assert.deepEqual(p.data.form.rows,[])
  assert.deepEqual(p.data.articles.map(a=>a.id),[''])
  session={actor:actor('desk'),storeId:'a'}
  await p.onShow()
  assert.equal(p.data.allowed,false)
  assert.equal(p.data.ready,false)
})

test('已有环境缺少首页运营接口时提示更新对应云函数', async t => {
  global.wx = {getStorageSync(){},setStorageSync(){},cloud:{
    callFunction:async () => ({result:{ok:false,retryable:false,message:'未知操作'}})
  }}
  t.after(()=>{delete global.wx})
  await assert.rejects(api.call('home.read',{section:'banners'},{storeId:'a'}),/首页运营接口.*ops/)
})

test('教练档案承接本店旧照片和介绍，必填校验及并发编辑均按教练隔离', async () => {
  const {recordKey} = require('../cloudfunctions/ops/content')
  const h = harness()
  const profile = (id,options) => h.run('management.coachProfile',{id},options)
  const blocks = [{type:'text',value:'训练经历'},{type:'image',value:image('lesson')}]
  await h.db.put('coaches','westCoach',{storeId:'b',name:'林老师',phone:'13800000001'})
  await h.db.put('settings',recordKey('a','team'),{storeId:'a',value:[{coachId:'coach',photo:image('portrait'),blocks}]})
  await h.db.put('settings',recordKey('b','team'),{storeId:'b',value:[{coachId:'westCoach',photo:image('west','b'),blocks:[]}]})
  const current = await profile('coach',manager)
  assert.deepEqual(current,{id:'coach',name:'林教练',phone:'13800000001',photo:image('portrait'),blocks,version:0})
  const save = value => h.run('management.saveCoach',{...current,...value},manager)
  for (const invalid of [{photo:image('west','b')},{blocks:[{type:'image',value:image('west','b')}]},
    {blocks:[{type:'text',value:' '}]},{blocks:[{type:'video',value:'x'}]}]) {
    await assert.rejects(save(invalid),/本店图片|段落文字|段落类型/)
  }
  await assert.rejects(profile('coach',desk),/管理员/)
  await assert.rejects(profile('westCoach',manager),/当前门店/)
  await assert.rejects(h.run('management.saveCoach',current,desk),/管理员/)
  assert.deepEqual(await profile('coach'),current)
  const edits = await Promise.allSettled([save({blocks:[...blocks].reverse()}),save({photo:image('new')})])
  assert.equal(edits.filter(r=>r.status === 'fulfilled').length,1)
  assert.match(edits.find(r=>r.status === 'rejected').reason.message,/教练档案已更新/)
  const saved = await profile('coach')
  await assert.rejects(save({version:1,photo:''}),/请选择照片/)
  await assert.rejects(save({version:1,blocks:[]}),/请至少添加一段介绍/)
  assert.deepEqual(await profile('coach'),saved)
  assert.equal((await profile('westCoach',west)).photo,image('west','b'))
})

test('教练设置新增与编辑共用图文表单，上传失败可重试，必填校验在上传前执行',async t => {
  const h = harness()
  let management
  global.Page = def => {management=def}
  require('../miniprogram/pages/management/index')
  delete global.Page
  const session = {actor:actor('manager'),storeId:'a',stores:[{id:'a',name:'东馆'}]}
  t.mock.method(api,'session',()=>session)
  t.mock.method(api,'open',async()=>session)
  t.mock.method(api,'call',(action,p,opts)=>h.run(action,p,{...opts,...manager}))
  const uploads = []
  let picked
  global.wx = {showToast(){},pageScrollTo(){},setNavigationBarTitle(){},
    chooseImage({success}){success({tempFilePaths:[picked]})},
    cloud:{async uploadFile({filePath,cloudPath}) {
      uploads.push(filePath)
      if (uploads.length === 2) throw new Error('图片上传中断')
      return {fileID:'cloud://env.bucket/'+cloudPath}
    }}}
  t.after(()=>{delete global.wx})
  const p = page(management,{section:'settings',tab:'coaches'})
  await p.refresh()
  await p.openForm(event({type:'saveCoach'}))
  assert.deepEqual(p.data.form.fields.map(f=>f.title),['姓名','手机号'])
  await p.submitForm()
  assert.match(p.data.error,/姓名/)
  p.updateField(event({index:0},'陈教练'))
  await p.submitForm()
  assert.match(p.data.error,/手机号/)
  p.updateField(event({index:1},'13800000002'))
  await p.submitForm()
  assert.match(p.data.error,/请选择照片/)
  picked='/tmp/portrait.jpg'
  await p.picture(event({path:'form.photo'}))
  await p.submitForm()
  assert.match(p.data.error,/请至少添加一段介绍/)
  p.addBlock(event({type:'text'}))
  p.input(event({path:'form.blocks[0].value'},'  '))
  await p.submitForm()
  assert.match(p.data.error,/文字段落/)
  p.input(event({path:'form.blocks[0].value'},'成人基础班'))
  p.addBlock(event({type:'image'}))
  await p.submitForm()
  assert.match(p.data.error,/图片段落/)
  assert.deepEqual(uploads,[])
  picked='/tmp/class.jpg'
  await p.picture(event({path:'form.blocks[1].value'}))
  p.rearrange(event({list:'blocks',action:'up',i:1}))
  await p.submitForm()
  assert.match(p.data.error,/图片上传中断/)
  assert.equal(p.data.form.blocks[0].value,picked)
  await p.submitForm()
  assert.deepEqual(uploads,['/tmp/portrait.jpg','/tmp/class.jpg','/tmp/class.jpg'])
  assert.equal(p.data.form,null)
  const coach = p.data.cfg.coaches.find(c=>c.name === '陈教练')
  await p.openForm(event({type:'saveCoach',id:coach.id,from:'coaches'}))
  assert.match(p.data.form.photo,/home-content\/a\//)
  assert.deepEqual(p.data.form.blocks.map(b=>b.type),['image','text'])
  assert.equal(p.data.form.blocks[1].value,'成人基础班')
  assert.match(p.data.form.blocks[0].value,/home-content\/a\//)
  const original = await h.run('management.coachProfile',{id:coach.id},manager)
  p.rearrange(event({list:'blocks',action:'remove',i:0}))
  p.rearrange(event({list:'blocks',action:'remove',i:0}))
  await p.submitForm()
  assert.match(p.data.error,/请至少添加一段介绍/)
  assert.deepEqual(await h.run('management.coachProfile',{id:coach.id},manager),original)
})


test('新旧档案全部必填，旧客户端只修改姓名时也检查已保存的照片和介绍', async () => {
  const h = harness()
  const info = {name:'王老师',phone:'13800000009'}
  const save = p => h.run('management.saveCoach',p,manager)
  await assert.rejects(save(info),/请选择照片/)
  await assert.rejects(save({...info,version:0,photo:image('new')}),/请至少添加一段介绍/)
  assert.equal((await h.db.list('coaches')).length,1)
  const legacy = await h.run('management.coachProfile',{id:'coach'},manager)
  assert.deepEqual([legacy.photo,legacy.blocks],['',[]])
  await assert.rejects(save({...info,id:'coach'}),/请选择照片/)
  const complete = {...info,id:'coach',version:0,photo:image('portrait'),blocks:[{type:'image',value:image('lesson')}]}
  await save(complete)
  await save({...info,id:'coach',name:'王教练'})
  const profile = await h.run('management.coachProfile',{id:'coach'},manager)
  assert.deepEqual([profile.name,profile.photo,profile.blocks],['王教练',complete.photo,complete.blocks])
})
