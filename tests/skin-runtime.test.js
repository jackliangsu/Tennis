const test = require('node:test')
const assert = require('node:assert/strict')
const {initialTheme,acceptTheme,themeData,syncPageTheme,withCustomerTheme} = require('../miniprogram/utils/customer-theme')
const api = require('../miniprogram/utils/api')
const presets = require('../cloudfunctions/ops/skin-presets.json')

function wxStorage(t) {
  const saved = global.wx
  const cache = new Map(), bars = []
  global.wx = {getStorageSync:key => cache.get(key),setStorageSync:(key,value) => cache.set(key,value),
    setNavigationBarColor:options => bars.push(options)}
  t.after(() => { if (saved) global.wx = saved; else delete global.wx })
  return {cache,bars}
}

test('滨江俱乐部的缓存版本及新发布版本在进场时沿用各自的首页配色', t => {
  const {cache} = wxStorage(t)
  const grass = presets.find(skin => skin.id === 'wimbledon')
  const riverside = {...grass,id:'skin_riverside_v1',name:'A · 滨江俱乐部',
    tokens:{...grass.tokens,header:'#FBF5EE',pageBackground:'#FAF5F1',text:'#0C2F19'}}
  const store = 'runtime-riverside'
  cache.set('tennis.customerTheme.v1.' + store,{skin:riverside,version:1})
  const cached = initialTheme(store)
  assert.equal(cached.openingBackground,riverside.tokens.pageBackground)
  assert.equal(cached.openingStyle,cached.themePageStyle)

  const revised = {...riverside,id:'skin_riverside_v2',tokens:{...riverside.tokens,pageBackground:'#F5F0E8'}}
  const published = acceptTheme(store,{skin:revised,version:2})
  assert.equal(published.openingBackground,revised.tokens.pageBackground)
  assert.equal(published.openingStyle,published.themePageStyle)
})

test('离线首访内置澳网，各门店分别缓存；低版本响应不能覆盖最新发布', t => {
  const {cache} = wxStorage(t)
  const [ao, paris, london, ny] = presets
  assert.deepEqual(initialTheme('runtime-new').skin,ao)
  for (const skin of presets) assert.deepEqual(themeData(skin).skin,skin)
  const fifth = {...london,id:'skin_fifth',name:'雾紫球场',tokens:{...london.tokens,primary:'#543056'}}
  acceptTheme('runtime-A',{skin:fifth,version:3})
  acceptTheme('runtime-B',{skin:paris,version:1})
  assert.equal(acceptTheme('runtime-A',{skin:ny,version:1}).skin.id,fifth.id)
  assert.match(initialTheme('runtime-A').themeStyle,/--skin-primary:#543056/)
  assert.equal(initialTheme('runtime-B').skin.id,paris.id)
  cache.set('tennis.customerTheme.v1.runtime-disk',{skin:fifth,version:3})
  assert.equal(initialTheme('runtime-disk').skin.id,fifth.id)
  const corrupt = {...paris,tokens:{...paris.tokens,primary:'red;background-image:url(example)'}}
  assert.equal(acceptTheme('runtime-A',{skin:corrupt,version:4}).skin.id,fifth.id)
  assert.equal(themeData(corrupt).skin.id,ao.id)
  // If the stored definition is unavailable, the server resolves its current publication to the default.
  assert.equal(acceptTheme('runtime-A',{skin:ao,version:3}).skin.id,ao.id)
  cache.set('tennis.customerTheme.v1.runtime-bad',{skin:corrupt,version:2})
  assert.equal(initialTheme('runtime-bad').skin.id,ao.id)
})

test('切换门店时忽略慢到的主题，离开页面后不更新原生导航，保留业务输入', async t => {
  const {bars} = wxStorage(t)
  const pending = new Map()
  t.mock.method(api,'call',(action, payload, {storeId}) => {
    assert.equal(action,'customer.theme')
    return new Promise((resolve,reject) => pending.set(storeId,{resolve,reject}))
  })
  const selected = {start:'10:00',end:'11:00'}
  const page = {data:{selected},setData(value) { Object.assign(this.data,value) }}
  const slow = syncPageTheme(page,'runtime-slow')
  const fast = syncPageTheme(page,'runtime-fast')
  pending.get('runtime-fast').resolve({skin:presets[3],version:2})
  await fast
  pending.get('runtime-slow').resolve({skin:presets[1],version:9})
  await slow
  assert.equal(page.data.skin.id,'us-open')
  assert.equal(bars.at(-1).frontColor,'#ffffff')
  assert.equal(bars.at(-1).backgroundColor,presets[3].tokens.header)
  const next = syncPageTheme(page,'runtime-fast')
  pending.get('runtime-fast').reject(new Error('离线'))
  await next
  assert.equal(page.data.skin.id,'us-open')
  assert.equal(page.data.selected,selected)
  const leaving = syncPageTheme(page,'runtime-hide')
  const count = bars.length
  page.themeHidden = true
  pending.get('runtime-hide').resolve({skin:presets[2],version:1})
  await leaving
  assert.equal(bars.length,count)
})

test('直达页优先读链接指定门店；从个人中心返回时重新识别顾客所选门店', async t => {
  const {cache} = wxStorage(t)
  const [ao, paris, london] = presets
  const ids = []
  cache.set('tennis.customerStore','runtime-pref')
  acceptTheme('runtime-link',{skin:london,version:4})
  acceptTheme('runtime-pref',{skin:paris,version:4})
  t.mock.method(api,'call',async (action,payload,opts) => {
    ids.push(opts.storeId)
    return {skin:ao,version:0}
  })
  const page = {...withCustomerTheme({data:{},onShow() { return 'business' }}),
    setData(value) { Object.assign(this.data,value) }}
  page.onLoad({storeId:'runtime-link'})
  assert.equal(page.data.skin.id,london.id)
  assert.equal(page.onShow(),'business')
  page.onHide()
  page.onLoad({})
  assert.equal(page.data.skin.id,paris.id)
  page.onShow()
  cache.set('tennis.customerStore','runtime-link')
  page.onHide()
  page.onShow()
  assert.deepEqual(ids,['runtime-link','runtime-pref','runtime-link'])
})
