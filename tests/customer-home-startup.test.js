const test = require('node:test')
const {homeViewport} = require('./support')
const assert = require('node:assert/strict')
const {setImmediate: settle} = require('node:timers/promises')
const [australian,clay,grass,hard] = require('../cloudfunctions/ops/skin-presets.json')

let definition
global.Page = value => { definition = value }
try { require('../miniprogram/pages/customer-home/index') } finally { delete global.Page }

function homepage(t, respond) {
  const storage = new Map()
  const actions = []
  const errors = []
  const bars = []
  t.mock.timers.enable({apis:['setTimeout']})
  global.wx = {...homeViewport(),
    getStorageSync:key => storage.get(key),
    setStorageSync:(key,value) => storage.set(key,value),
    removeStorageSync:key => storage.delete(key),
    setNavigationBarColor:colors => bars.push(colors),
    setNavigationBarTitle() {},
    pageScrollTo() {},
    cloud:{async callFunction({data}) {
      actions.push(data.action)
      return {result:await respond(data)}
    }}
  }
  t.after(() => { delete global.wx })
  function newPage(options = {}) {
    const page = {...definition,data:{...definition.data},setData(patch,done) {
      Object.assign(this.data,patch)
      if (patch.error) errors.push(patch.error)
      done?.()
    }}
    page.onLoad(options)
    return page
  }
  return {page:newPage({storeId:'a'}),newPage,storage,actions,errors,bars,
    async advance(ms) { await settle(); t.mock.timers.tick(ms); await settle() }}
}

const home = {ok:true,data:{stores:[{id:'a'}],store:{id:'a'},content:null}}

function venue(title = '昨日动态') {
  const stores = [{id:'a',name:'东馆'},{id:'b',name:'西馆'}]
  return {ok:true,data:{merchantName:'网球',store:stores[0],stores,content:{guide:{hours:'9–21'},coaches:[],
    banners:[{target:'none',image:'cover'},{target:'activity',image:'match',targetId:'s'}],
    articles:[{id:'news',title,createdAt:1}],upcoming:[{id:'s',date:'2026-12-02',kind:'group',fee:100,available:2}]}}}
}

function imageNode(asset, top, left = 0) {
  return {dataset:{asset},top,bottom:top + 80,left,right:left + 100}
}

function imageEvent(page, asset, type = 'load', round = page.data.mediaRound) {
  page.mediaSettled({type,currentTarget:{dataset:{round,asset}}})
}

test('进场提示在首页加载期间显示商户名称，改名后下次进入其他门店也沿用新名称',async t => {
  let finishHome
  const {page,newPage} = homepage(t,({action}) => action === 'session.open'
    ? {ok:true,data:{actor:null,merchantName:'ACE网球'}}
    : new Promise(resolve => { finishHome = resolve }))
  Object.assign(wx,homeViewport([imageNode('banner0',80)]))
  assert.equal(page.data.merchantName,'')
  const pending = page.onShow()
  await settle()
  assert.equal(page.data.opening,true)
  assert.equal(page.data.merchantName,'ACE网球')
  const result = venue()
  result.data.merchantName = '滨江网球俱乐部'
  finishHome(result)
  await settle()
  assert.equal(page.data.opening,true)
  assert.equal(page.data.merchantName,'滨江网球俱乐部')
  imageEvent(page,'banner0')
  await pending
  assert.equal(newPage({storeId:'b'}).data.merchantName,'滨江网球俱乐部')
})

test('进场首屏优先使用目标门店的缓存皮肤，最新皮肤在首图加载期间生效',async t => {
  const lastStore = 'opening-last', linkedStore = 'opening-linked'
  const result = venue()
  result.data.store.id = linkedStore
  result.data.theme = {version:2,skin:hard}
  const {newPage,storage,bars} = homepage(t,({action}) => action === 'session.open'
    ? {ok:true,data:{actor:null}} : result)
  storage.set('tennis.customerStore',lastStore)
  storage.set('tennis.customerTheme.v1.' + lastStore,{version:1,skin:grass})
  storage.set('tennis.customerTheme.v1.' + linkedStore,{version:1,skin:clay})
  assert.equal(newPage().data.skin.id,grass.id)
  assert.equal(bars.at(-1).backgroundColor,grass.tokens.soft)
  assert.equal(newPage({storeId:'opening-uncached'}).data.skin.id,australian.id)
  assert.equal(bars.at(-1).backgroundColor,australian.tokens.header)
  const imported = {...grass,id:'skin_imported_grass',tokens:{...grass.tokens,header:'#FBF5EE'}}
  storage.set('tennis.customerTheme.v1.opening-imported',{version:1,skin:imported})
  newPage({storeId:'opening-imported'})
  assert.equal(bars.at(-1).backgroundColor,imported.tokens.header)

  const page = newPage({storeId:linkedStore})
  assert.equal(page.data.opening,true)
  assert.equal(page.data.skin.id,clay.id)
  assert.equal(bars.at(-1).backgroundColor,clay.tokens.soft)
  Object.assign(wx,homeViewport([imageNode('banner0',80)]))
  const pending = page.onShow()
  await settle()
  assert.equal(page.data.opening,true)
  assert.equal(page.data.skin.id,hard.id)
  assert.equal(bars.at(-1).backgroundColor,hard.tokens.soft)
  assert.equal(bars.at(-1).frontColor,'#000000')
  imageEvent(page,'banner0')
  await pending
  assert.equal(page.data.opening,false)
  assert.equal(bars.at(-1).backgroundColor,hard.tokens.header)
  assert.equal(bars.at(-1).frontColor,'#ffffff')
})

test('数据和首屏最后一张图片都就绪后揭开首页，屏外图片不阻塞',async t => {
  let finishAccess
  const {page} = homepage(t,({action}) => action === 'session.open'
    ? new Promise(resolve => { finishAccess = resolve }) : venue())
  Object.assign(wx,homeViewport([imageNode('banner0',10),imageNode('coach0',600),
    imageNode('article0',770),imageNode('coach2',600,360)], [{left:12,right:350},{bottom:40},{top:750}]))
  const pending = page.onShow()
  await settle()
  assert.equal(page.data.opening,true)
  assert.equal(page.data.content.upcoming.length,1)
  imageEvent(page,'banner0')
  page.onResize()
  assert.equal(page.data.opening,true)
  finishAccess({ok:true,data:{actor:null}})
  await settle()
  assert.equal(page.data.content.upcoming.length,1)
  assert.equal(page.data.opening,true)
  imageEvent(page,'coach0')
  await pending
  assert.equal(page.data.opening,false)
  assert.deepEqual(page.data.failedMedia,{})
})

test('慢图超时或失败时一次显示替代内容，已取消轮次的回调无效',async t => {
  const {page,advance} = homepage(t,() => venue())
  Object.assign(wx,homeViewport([imageNode('banner0',0),imageNode('coach0',250)]))
  const old = page.load('a')
  await settle()
  const oldRound = page.data.mediaRound
  page.onHide()
  await old
  const current = page.load('a')
  await settle()
  imageEvent(page,'banner0','load',oldRound)
  imageEvent(page,'coach0','error')
  assert.equal(page.data.opening,true)
  await advance(8000)
  await current
  assert.equal(page.data.opening,false)
  assert.deepEqual(page.data.failedMedia,{coach0:true,banner0:true})
  imageEvent(page,'banner0')
  assert.ok(page.data.failedMedia.banner0)
})

test('再次启动等待完整首页，同店返回在刷新期间保留上一屏',async t => {
  let response = venue(), finish
  const {page,newPage} = homepage(t,({action}) => {
    if (action === 'session.open') return {ok:true,data:{actor:null}}
    return response || new Promise(resolve => { finish = resolve })
  })
  await page.onShow()
  page.onUnload()
  const reopened = newPage()
  response = null
  const reload = reopened.onShow()
  assert.equal(reopened.data.opening,true)
  assert.equal(reopened.data.content,null)
  assert.equal(reopened.data.canOpenOps,null)
  finish(venue('今日动态'))
  await reload
  assert.equal(reopened.data.content.articles[0].title,'今日动态')
  assert.equal(reopened.data.content.upcoming[0].available,2)
  const visible = reopened.data.content
  reopened.onHide()
  const refresh = reopened.onShow()
  assert.equal(reopened.data.content,visible)
  finish(venue('最新动态'))
  await refresh
  assert.equal(reopened.data.content.articles[0].title,'最新动态')
})

test('断网仍保留门店资料和重试入口，停用结果清除旧缓存，切店不会闪现原店',async t => {
  let response = venue()
  const {page,newPage,advance} = homepage(t,({action}) => {
    if (action === 'session.open') return {ok:true,data:{actor:null}}
    if (!response) throw new Error('cloud.callFunction:fail')
    return response
  })
  await page.onShow()
  response = null
  const offline = page.onShow()
  await advance(1000)
  await advance(1000)
  await offline
  assert.ok(page.data.error)
  assert.equal(page.data.content.articles[0].title,'昨日动态')
  assert.deepEqual(page.data.content.upcoming,[])
  response = venue('已恢复')
  await page.retry()
  assert.equal(page.data.error,'')
  assert.equal(page.data.content.articles[0].title,'已恢复')
  const other = newPage({storeId:'b'})
  response = {ok:true,data:{store:null,stores:[{id:'c'},{id:'d'}],content:null}}
  const switched = other.onShow()
  assert.equal(other.data.content,null)
  await switched
  assert.equal(other.data.store,null)
  const reopened = newPage()
  const reload = reopened.onShow()
  assert.equal(reopened.data.content,null)
  await reload
  assert.deepEqual(reopened.data.stores.map(s => s.id),['c','d'])
})

test('过期或损坏的首页缓存回退到首次加载，成功后可重新缓存',async t => {
  const {page,newPage,storage} = homepage(t,({action}) =>
    action === 'session.open' ? {ok:true,data:{actor:null}} : venue())
  await page.onShow()
  const key = [...storage.keys()].find(key => key.startsWith('tennis.customerHome.'))
  for (const bad of [{...storage.get(key),savedAt:1},{savedAt:Date.now(),home:{store:{id:'a'}}}]) {
    storage.set(key,bad)
    const next = newPage()
    const load = next.onShow()
    assert.equal(next.data.content,null)
    await load
    assert.equal(next.data.store.id,'a')
    assert.equal(storage.get(key).home.store.id,'a')
  }
})

test('重载时首次云调用失败，首页和员工入口自动恢复，期间持续显示加载状态',async t => {
  const seen = new Set()
  const {page,errors,actions,advance} = homepage(t,({action,payload}) => {
    if (!seen.has(action)) { seen.add(action); throw new Error('cloud.callFunction:fail') }
    if (action === 'session.open') return {ok:true,data:{actor:{role:'desk'}}}
    assert.equal(payload.preferredStoreId,'a')
    return home
  })
  const load = page.onShow()
  await settle()
  assert.equal(page.data.loading,true)
  assert.equal(page.data.canOpenOps,null)
  await advance(1000)
  await load
  assert.deepEqual(errors,[])
  assert.equal(actions.length,4)
  assert.equal(page.data.loading,false)
  assert.equal(page.data.store.id,'a')
  assert.equal(page.data.canOpenOps,true)
})

test('持续连接失败才显示重连，手动重试可以恢复；明确的业务错误即时返回',async t => {
  let state = 'offline'
  const {page,actions,errors,advance,storage,bars} = homepage(t,() => {
    if (state === 'offline') throw new Error('cloud.callFunction:fail')
    if (state === 'disabled') return {ok:false,message:'门店已停用'}
    return home
  })
  const load = page.load('a')
  await advance(1000)
  assert.equal(page.data.loading,true)
  assert.deepEqual(errors,[])
  await advance(1000)
  await load
  assert.deepEqual(errors,['暂时无法读取场馆信息，请稍后重试'])
  assert.equal(actions.length,3)
  state = 'online'
  await page.retry()
  assert.equal(page.data.store.id,'a')
  assert.equal(page.data.error,'')
  state = 'disabled'
  storage.set('tennis.customerTheme.v1.opening-disabled',{version:1,skin:grass})
  const disabled = page.load('opening-disabled')
  assert.equal(bars.at(-1).backgroundColor,grass.tokens.soft)
  await disabled
  assert.equal(page.data.error,'门店已停用')
  assert.equal(page.data.opening,false)
  assert.equal(bars.at(-1).backgroundColor,grass.tokens.header)
  assert.equal(actions.length,5)
})

test('切店或离开首页后，旧请求停止重试',async t => {
  const {page,actions,errors,advance} = homepage(t,({payload}) => {
    if (payload.preferredStoreId === 'old') throw new Error('cloud.callFunction:fail')
    return home
  })
  const prior = page.load('old')
  await settle()
  await page.load('a')
  await advance(1000)
  await prior
  assert.equal(page.data.store.id,'a')
  const hidden = page.load('old')
  await settle()
  page.onHide()
  await advance(1000)
  await hidden
  assert.deepEqual(errors,[])
  assert.equal(actions.length,3)
})
