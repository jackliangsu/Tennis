const test = require('node:test')
const {homeViewport} = require('./support')
const assert = require('node:assert/strict')
const api = require('../miniprogram/utils/api')
const {initialTheme} = require('../miniprogram/utils/customer-theme')
const [australian,clay,grass,hard] = require('../cloudfunctions/ops/skin-presets.json')

let home
global.Page = definition => { home = definition }
try { require('../miniprogram/pages/customer-home/index') } finally { delete global.Page }

function pageFor(t, options) {
  let receive
  const writes = [], reads = [], routes = []
  const storage = new Map([['tennis.customerStore','previous-store']])
  const oldWx = global.wx
  global.wx = {...homeViewport(),
    getStorageSync(key) { reads.push(key); return storage.get(key) },
    setStorageSync(key,value) { writes.push(key); storage.set(key,value) },
    setNavigationBarTitle() {},
    navigateTo({url}) { routes.push(url) },
    navigateBack() { routes.push('back') }
  }
  t.after(() => { global.wx = oldWx })
  const page = {...home,data:{...home.data},setData(patch,done) { Object.assign(this.data,patch); done?.() },
    getOpenerEventChannel() {
      return {
        on(event,fn) { assert.equal(event,'skinPreview'); receive = fn },
        off(event,fn) { assert.equal(fn,receive); receive = null }
      }
    }}
  page.onLoad(options)
  return {page,writes,reads,routes,send:skin => receive({skin})}
}
function live(storeId,skin,version) {
  const store = {id:storeId,name:storeId}
  return {store,stores:[store],theme:{version,skin},content:{
    banners:[{image:'poster',description:'海报标题',target:'none'}],articles:[],coaches:[],upcoming:[],guide:{}
  }}
}

test('预览只读取指定店首页，事件先后均沿用草稿且不更新选店和皮肤缓存',async t => {
  const {page,writes,reads,routes,send} = pageFor(t,{preview:'1',storeId:'preview-only'})
  const actions = []
  t.mock.method(api,'call',async (action,payload) => {
    actions.push(action)
    assert.equal(payload.preferredStoreId,'preview-only')
    return live('preview-only',hard,8)
  })
  await page.onShow()
  assert.equal(page.data.previewReady,false)
  send(clay)
  assert.equal(page.data.skin.id,clay.id)
  await page.onShow()
  assert.equal(page.data.skin.id,clay.id)
  assert.equal(page.data.store.id,'preview-only')
  assert.equal(page.data.content.banners[0].image,'poster')
  for (const action of ['switchStore','select','book','open','profile','copyContactWechat','callCustomerService','navigateToStore']) page[action]()
  assert.deepEqual(actions,['customer.home','customer.home'])
  assert.deepEqual(writes,[])
  assert.deepEqual(reads,[])
  assert.deepEqual(routes,[])
  page.closePreview()
  assert.deepEqual(routes,['back'])
  page.onUnload()
})

test('预览门店停用时不展示其它门店的内容',async t => {
  const {page,send,writes} = pageFor(t,{preview:'1',storeId:'closed-store'})
  send(australian)
  t.mock.method(api,'call',async () => live('other-store',clay,10))
  await page.onShow()
  assert.match(page.data.error,/门店/)
  assert.equal(page.data.content,null)
  assert.deepEqual(writes,[])
})

test('跨店响应倒序时只接受最后选择的门店皮肤，首次渲染按店命中缓存',async t => {
  const {page} = pageFor(t,{})
  const waiting = new Map()
  t.mock.method(api,'call',(_,payload) => new Promise(resolve => waiting.set(payload.preferredStoreId,resolve)))
  const first = page.load('skin-home-early')
  const second = page.load('skin-home-late')
  waiting.get('skin-home-late')(live('skin-home-late',grass,2))
  await second
  waiting.get('skin-home-early')(live('skin-home-early',hard,8))
  await first
  assert.equal(page.data.skin.id,grass.id)
  assert.equal(initialTheme('skin-home-early').skin.id,australian.id)
  const loading = page.load('skin-home-late')
  assert.equal(page.data.skin.id,grass.id)
  waiting.get('skin-home-late')(live('skin-home-late',clay,3))
  await loading
  assert.equal(page.data.skin.id,clay.id)
})
