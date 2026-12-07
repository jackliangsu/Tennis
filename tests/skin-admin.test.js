const test = require('node:test')
const assert = require('node:assert/strict')
const api = require('../miniprogram/utils/api')
const defaults = require('../miniprogram/utils/default-skin')

let definition
global.Page = page => { definition = page }
try { require('../miniprogram/pages/skins/index') } finally { delete global.Page }

function setup(t, mode = 'store', role = 'manager') {
  const session = {actor:{id:'staff', role}, storeId:'a', stores:[{id:'a', name:'一店'}, {id:'b', name:'二店'}]}
  t.mock.method(api, 'open', async () => session)
  t.mock.method(api, 'session', () => session)
  const previews = [], routes = []
  global.wx = {
    setNavigationBarTitle() {}, showToast() {},
    showModal({success}) { success({confirm:true}) },
    navigateTo({url, success}) {
      routes.push(url)
      success?.({eventChannel:{emit(event, data) { previews.push({event, data}) }}})
    }
  }
  t.after(() => { delete global.wx })
  const page = {...definition, data:{...definition.data}, setData(next) { Object.assign(this.data, next) }}
  page.onLoad({mode})
  const skins = [defaults, {...defaults, id:'custom-1', name:'江畔', revision:1}, {...defaults, id:'custom-2', name:'江畔', revision:2}]
  const active = {skinId:defaults.id, version:4}
  const actions = []
  const request = t.mock.method(api, 'call', async (action, payload, {storeId}) => {
    actions.push({action,payload,storeId})
    if (action === 'skin.list') return {skins,active}
    if (action === 'skin.preview') return {skin:{...defaults, id:'new', name:'海风'}}
    if (action === 'skin.import') {
      const skin = {...defaults, id:'new', name:'海风'}
      skins.push(skin)
      return {skin}
    }
    if (action === 'skin.apply') return {skinId:payload.skinId, version:active.version + 1}
    assert.fail(action)
  })
  return {page, session, skins, actions, request, previews, routes}
}
const choose = (page,id) => page.choose({currentTarget:{dataset:{id}}})
const enter = (page,code) => page.editCode({detail:{value:code}})

test('历史版可单独预览和应用，预览传递本店及指定版本，应用提交门店发布序号',async t => {
  const {page, skins, actions, previews, routes} = setup(t)
  await page.onShow()
  choose(page, skins[1].id)
  page.previewHome()
  assert.deepEqual(previews,[{event:'skinPreview',data:{skin:skins[1]}}])
  assert.equal(routes[0],'/pages/customer-home/index?preview=1&storeId=a')
  assert.equal(actions.length,1)
  await page.applySkin()
  assert.deepEqual(actions.at(-1),{action:'skin.apply',payload:{skinId:'custom-1', version:4},storeId:'a'})
  assert.equal(page.data.activeId,'custom-1')
  await page.applySkin()
  assert.equal(actions.length,2)
})

test('导入前校验，修改代码使校验失效，导入后可携带选择进入门店应用',async t => {
  const {page, actions, routes} = setup(t,'library','merchant')
  await page.onShow()
  enter(page,'draft')
  await page.importSkin()
  assert.equal(actions.length,1)
  await page.validateCode()
  page.previewHome()
  enter(page,'revised')
  await page.importSkin()
  assert.equal(actions.filter(item => item.action === 'skin.import').length,0)
  await page.validateCode()
  await page.onShow()
  assert.equal(page.data.isDraft,true)
  await page.importSkin()
  assert.equal(page.data.selection.id,'new')
  assert.equal(page.data.activeId,defaults.id)
  assert.deepEqual(actions.find(item => item.action === 'skin.import').payload,{code:'revised'})
  assert.equal(actions.filter(item => item.action === 'skin.apply').length,0)
  page.openStore()
  assert.equal(routes.at(-1),'/pages/skins/index?mode=store&skinId=new')
})

test('商户在门店页预览和导入皮肤，留在本页并单独确认发布',async t => {
  const {page, actions, routes, previews} = setup(t,'store','merchant')
  await page.onShow()
  assert.equal(page.data.canImport,true)
  page.toggleEditor()
  assert.equal(page.data.editorOpen,true)
  enter(page,page.data.sample)
  await page.validateCode()
  assert.equal(page.data.isDraft,true)
  const draft = page.draft
  page.previewHome()
  assert.deepEqual(previews,[{event:'skinPreview',data:{skin:draft}}])
  await page.onShow()
  await page.applySkin()
  assert.equal(actions.some(row => row.action === 'skin.apply'),false)

  await page.importSkin()
  assert.deepEqual(actions.find(row => row.action === 'skin.import'),{
    action:'skin.import',payload:{code:page.data.sample},storeId:'a'
  })
  assert.deepEqual(routes,['/pages/customer-home/index?preview=1&storeId=a'])
  assert.equal(page.data.selection.id,draft.id)
  assert.equal(page.data.isDraft,false)
  assert.equal(page.data.editorOpen,false)
  assert.equal(page.data.activeId,defaults.id)
  let confirmed = false
  global.wx.showModal = ({success}) => success({confirm:confirmed})
  await page.applySkin()
  assert.equal(actions.some(row => row.action === 'skin.apply'),false)
  confirmed = true
  await page.applySkin()
  assert.deepEqual(actions.at(-1),{action:'skin.apply',payload:{skinId:draft.id,version:4},storeId:'a'})
  assert.equal(page.data.activeId,draft.id)
})

test('无权限用户直达不读取皮肤，门店管理员不能使用导入动作',async t => {
  const {page, session, actions} = setup(t,'library','manager')
  await page.onShow()
  assert.equal(page.data.allowed,false)
  assert.equal(actions.length,0)
  page.onLoad({mode:'store'})
  await page.onShow()
  assert.equal(page.data.canImport,false)
  page.toggleEditor()
  assert.equal(page.data.editorOpen,false)
  enter(page,page.data.sample)
  assert.equal(page.data.code,'')
  page.setData({code:page.data.sample})
  await page.validateCode()
  await page.importSkin()
  session.actor.role = 'desk'
  await page.onShow()
  await page.applySkin()
  assert.deepEqual(actions.map(item => item.action),['skin.list'])
  assert.equal(page.data.allowed,false)
})

test('切店后忽略旧门店读取、确认和预览结果',async t => {
  const {page, session, request, skins, actions, previews} = setup(t)
  await page.onShow()
  let confirm
  global.wx.showModal = ({success}) => { confirm = success }
  choose(page, skins[1].id)
  const publishing = page.applySkin()
  session.storeId = 'b'
  confirm({confirm:true})
  await publishing
  page.previewHome()
  assert.equal(previews.length,0)
  assert.equal(actions.filter(row => row.action === 'skin.apply').length,0)
  let old
  session.storeId = 'a'
  request.mock.mockImplementation((_,__,{storeId}) => storeId === 'a' ? new Promise(resolve => { old = resolve }) :
    Promise.resolve({skins, active:{skinId:'custom-2',version:2}}))
  const previous = page.onShow()
  await new Promise(resolve => setImmediate(resolve))
  session.storeId = 'b'
  await page.onShow()
  old({skins, active:{skinId:defaults.id,version:99}})
  await previous
  assert.equal(page.data.activeId,'custom-2')
  assert.equal(page.data.storeName,'二店')
})

test('页面内置示例可以由商户导入、由店长在门店生效并被公开读取',async t => {
  const {makeHarness} = require('./support')
  const backend = makeHarness({stores:[{id:'a',name:'一店'}, {id:'b',name:'二店'}]})
  const {page, session, request} = setup(t,'library','merchant')
  request.mock.mockImplementation((action,payload,{storeId}) => backend.run(action,payload,
    {storeId,actor:{id:'staff',role:session.actor.role,storeId:'a'}}))
  await page.onShow()
  assert.equal(page.data.rows.length,4)
  enter(page,page.data.sample)
  await page.validateCode()
  assert.equal(page.data.isDraft,true)
  const draftId = page.data.selection.id
  assert.match(page.data.selection.style,/--skin-primary:#215582/)
  await page.importSkin()
  assert.equal(page.data.selection.id,draftId)
  assert.equal(page.data.rows.length,5)
  session.actor.role = 'manager'
  page.onLoad({mode:'store',skinId:draftId})
  await page.onShow()
  assert.equal(page.data.selection.id,draftId)
  await page.applySkin()
  const published = await backend.run('customer.theme',{}, {storeId:'a'})
  const secondStore = await backend.run('customer.theme',{}, {storeId:'b'})
  assert.equal(published.skin.id,draftId)
  assert.equal(published.skin.home.shortcutsStyle,'outline')
  assert.equal(secondStore.skin.id,defaults.id)
})

test('后台发布中恢复前台会等待写入，再载入最新生效皮肤',async t => {
  const {page, skins, request} = setup(t)
  let active = {skinId:defaults.id,version:0}, commit, reads = 0
  request.mock.mockImplementation((action,payload) => {
    if (action === 'skin.list') { reads++; return Promise.resolve({skins,active}) }
    assert.equal(action,'skin.apply')
    return new Promise(resolve => { commit = () => resolve(active = {skinId:payload.skinId,version:1}) })
  })
  await page.onShow()
  choose(page,skins[1].id)
  const saving = page.applySkin()
  await new Promise(resolve => setImmediate(resolve))
  await page.onShow()
  assert.equal(page.data.busy,true)
  assert.equal(reads,1)
  commit()
  await saving
  assert.equal(page.data.activeId,skins[1].id)
  assert.equal(page.active.version,1)
  assert.equal(page.data.busy,false)
  assert.equal(reads,2)
})
