const test = require('node:test')
const assert = require('node:assert/strict')
const {makeHarness,homeViewport} = require('./support')
const {createService} = require('../cloudfunctions/ops/service')
const {recordKey} = require('../cloudfunctions/ops/content')

const now = Date.parse('2027-01-02T08:00:00+08:00')
const setting = (section,value,id) => ({id:recordKey('a',section,id),storeId:'a',value})
const act = (id,hour) => ({id,title:id,storeId:'a',kind:'group',status:'open',cutoffAt:now+3600000,
  date:'2027-01-02',start:hour+':00',end:hour+':30',capacity:1,fee:4000,coachName:'王教练',actorId:'secret'})
function venue() {
  const {db} = makeHarness({
    stores:[{id:'a',name:'东馆',address:'东路',password:'secret'},{id:'b',name:'西馆',address:'西路'}],
    activities:['a','b','c','d','e'].map((id,i) => act(id,String(i+11))),
    coaches:[{id:'c',storeId:'a',enabled:true,name:'王教练',phone:'13800000001',memberId:'secret'},
      {id:'disabled',storeId:'a',enabled:false,name:'张教练',phone:'13800000002'}],
    settings:[setting('banners',[{image:'img1',target:'activity',targetId:'a'},{image:'img2',target:'none'},
      {image:'img3',target:'article',targetId:'story'}]),setting('articles',[{id:'story',createdAt:now}]),
      setting('article',{title:'春日球会',category:'回顾',blocks:[{type:'text',value:'第一场'}],activityId:'a'},'story'),
      setting('team',[{coachId:'c',photo:'photo1',blocks:[{type:'text',value:'教学介绍'}]}]),
      setting('contact',{wechat:'EastClub'}),setting('guide',{hours:'07:00-22:00',facilities:'更衣室',photos:['old-photo'],transport:'步行',latitude:'31.1',longitude:'121.2'})]
  })
  const dispatch = createService({db},{clock:() => now})
  return {db,home:preferredStoreId => dispatch('unregistered',{action:'customer.home',payload:{preferredStoreId}}),
    content:(storeId,kind,id) => dispatch('unregistered',{action:'customer.content',storeId,payload:{kind,id}})}
}

test('首次自动进入首家营业门店，再次进入沿用上次选择',async () => {
  const {db,home} = venue()
  const initial = await home('')
  assert.equal(initial.store.id,'a')
  assert.equal(initial.content.hasContact,true)
  assert.deepEqual(initial.content.guide,{hours:'07:00-22:00',facilities:'更衣室'})
  assert.equal((await home('b')).store.id,'b')
  await db.put('stores','a',{name:'东馆',enabled:false})
  await db.put('stores','c',{name:'南馆'})
  assert.equal((await home()).store.id,'b')
  assert.equal((await home('a')).store,null)
})

test('单店自动切换，零店清空旧内容',async () => {
  const {db,home,content} = venue()
  const initial = await home()
  assert.deepEqual(initial.stores.map(s => Object.keys(s).sort()),[['address','id','name'],['address','id','name']])
  assert.equal((await home('a')).store.address,'东路')
  await db.put('stores','a',{name:'东馆',enabled:false})
  const west = await home('a')
  assert.equal(west.store.id,'b')
  assert.deepEqual(west.content.banners,[])
  assert.equal(west.content.hasContact,false)
  await assert.rejects(content('a','contact'),/停用/)
  await db.put('stores','b',{name:'西馆',enabled:false})
  assert.deepEqual(await home('a'),{merchantName:'ACE网球',stores:[],store:null,content:null})
})

test('首页直接返回本店客服微信及二维码，支持只填一项、清空和切店',async () => {
  const {db,home} = venue()
  const qr = 'cloud://env.bucket/home-content/b/qr.png'
  const defaultCopy = {title:'联系客服',description:'订场咨询 · 活动报名\n课程咨询 · 改期取消',phone:''}
  const searchHint = '微信搜索下方账号，加我为朋友。'
  const scanHint = '扫一扫二维码，加我为朋友。'
  const update = value => db.put('settings',recordKey('b','contact'),{storeId:'b',value})
  assert.deepEqual((await home('a')).content.contact,{...defaultCopy,hint:searchHint,wechat:'EastClub',qr:''})
  assert.equal((await home('b')).content.contact,null)
  await update({qr,title:'添加客服微信',description:'订场咨询 · 改期取消 · 课程顾问',privateNote:'内部备注'})
  assert.deepEqual((await home('b')).content.contact,{...defaultCopy,hint:scanHint,wechat:'',qr})
  await update({wechat:'WestClub',qr})
  assert.deepEqual((await home('b')).content.contact,{...defaultCopy,hint:scanHint,wechat:'WestClub',qr})
  assert.deepEqual((await home('a')).content.contact,{...defaultCopy,hint:searchHint,wechat:'EastClub',qr:''})
  await update({wechat:'',qr:''})
  assert.equal((await home('b')).content.contact,null)
})

test('轮播按有效目标保序，近期卡片跳过轮播并在场次失效时补位',async () => {
  const {db,home,content} = venue()
  const first = (await home('a')).content
  assert.deepEqual(first.banners.map(b => b.image),['img1','img2','img3'])
  assert.deepEqual(first.upcoming.map(a => a.id),['b','c','d'])
  assert.equal(first.upcoming[0].actorId,undefined)
  assert.equal(first.upcoming[0].fee,4000)
  await db.put('orders','full',{storeId:'a',activityId:'b',date:'2027-01-02',status:'confirmed'})
  assert.deepEqual((await home('a')).content.upcoming.map(a => a.id),['c','d','e'])
  await db.put('activities','a',{...act('a','11'),status:'cancelled'})
  await db.put('settings',recordKey('a','articles'),{value:[]})
  const next = (await home('a')).content
  assert.deepEqual(next.banners.map(b => b.image),['img2'])
  assert.equal(next.articles.length,0)
  await assert.rejects(content('a','article','story'),/移除/)
})

test('公开名片、文章和教练档案隔离门店且保留旧版介绍',async () => {
  const {db,home,content} = venue()
  const page = await home('a')
  assert.deepEqual(page.content.coaches,[{id:'c',name:'王教练',photo:'photo1'}])
  const coach = await content('a','coach','c')
  assert.equal(coach.blocks[0].value,'教学介绍')
  assert.equal(coach.phone,'')
  assert.equal(JSON.stringify(coach).includes('13800000001'),false)
  assert.equal((await content('a','contact')).wechat,'EastClub')
  await assert.rejects(content('b','coach','c'),/下架/)
  await assert.rejects(content('b','article','story'),/移除/)
  await assert.rejects(content('b','contact'),/暂无/)
  assert.deepEqual((await content('a','article','story')).activity,{id:'a',title:'a'})
  await db.put('activities','a',{...act('a','11'),cutoffAt:now})
  const article = await content('a','article','story')
  assert.equal(article.title,'春日球会')
  assert.equal(article.activity,null)
})

test('到店导航仅返回当前有效的地图选点，过滤旧指南坐标及选点的额外字段',async () => {
  const {db,home} = venue()
  const point = {latitude:31.12,longitude:121.43}
  await db.put('stores','b',{name:'西馆',address:'西路',navigationPoint:{...point,privateNote:'内部'}})
  assert.equal((await home('a')).store.navigationPoint,undefined)
  assert.deepEqual((await home('b')).store.navigationPoint,point)
  await db.put('stores','b',{name:'西馆',address:'西路',navigationPoint:{latitude:91,longitude:120}})
  assert.equal((await home('b')).store.navigationPoint,undefined)
})

test('切店时清除旧信息，已发出的旧请求无法覆盖新门店',async t => {
  const api = require('../miniprogram/utils/api')
  let definition
  global.Page = page => {definition=page}
  require('../miniprogram/pages/customer-home/index')
  delete global.Page
  const requests = new Map()
  t.mock.method(api,'call',(_,p) => new Promise(resolve => requests.set(p.preferredStoreId,resolve)))
  const storage = new Map()
  global.wx = {...homeViewport(),setNavigationBarTitle(){},setStorageSync:(key,value)=>storage.set(key,value)}
  t.after(() => {delete global.wx})
  const page = {...definition,data:{...definition.data},setData(p,cb){Object.assign(this.data,p);cb?.()}}
  page.onLoad({})
  const {db,home} = venue()
  const point = {latitude:31.21,longitude:121.36}
  await db.put('stores','b',{name:'西馆',address:'西路',navigationPoint:point})
  const key = recordKey('b','contact')
  await db.put('settings',key,{storeId:'b',value:{wechat:'WestA / WestB／WestA',qr:'',phone:'13800000002'}})
  const copied = []
  global.wx.setClipboardData = ({data}) => copied.push(data)
  const calls = []
  global.wx.openLocation = ({fail,...destination}) => calls.push(destination)
  const old = page.load('a')
  const current = page.load('b')
  assert.equal(page.data.content,null)
  requests.get('b')(await home('b'))
  await current
  requests.get('a')(await home('a'))
  await old
  assert.equal(page.data.store.id,'b')
  assert.equal(storage.get('tennis.customerStore'),'b')
  assert.deepEqual(page.data.content.contact.accounts,['WestA','WestB'])
  for (const account of ['EastClub','WestB']) page.copyContactWechat({currentTarget:{dataset:{account}}})
  assert.deepEqual(copied,['WestB'])
  const dialled = []
  global.wx.makePhoneCall = ({phoneNumber}) => dialled.push(phoneNumber)
  page.callCustomerService()
  page.setData({content:{guide:{phone:'021-0000-0000'},contact:null}})
  page.callCustomerService()
  assert.deepEqual(dialled,['13800000002'])
  page.navigateToStore()
  assert.deepEqual(calls,[{...point,name:'西馆',address:'西路'}])
  page.setData({store:{id:'a',name:'东馆',address:'东路'}})
  page.navigateToStore()
  assert.equal(calls.length,1)
})
