const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname,'../miniprogram')
const app = require('../miniprogram/app.json')
const {groupsForRole} = require('../miniprogram/utils/navigation')

const ids = items => items.map(item=>item.id)
let shellMethods
function createShell(active, current) {
  if (!shellMethods) {
    global.Component = definition => { shellMethods = definition.methods }
    try { require('../miniprogram/components/ops-shell/index') }
    finally { delete global.Component }
  }
  return {...shellMethods,data:{active,current},setData(values){Object.assign(this.data,values)}}
}

test('front desk reaches calendars, enrollments, trial lessons, orders and member records', () => {
  assert.deepEqual(groupsForRole(null),[])
  const groups = groupsForRole('desk')
  assert.deepEqual(ids(groups),['daily','members'])
  assert.deepEqual(ids(groups[0].items),['dashboard','calendar','activities','trials','orders','closures'])
  assert.deepEqual(ids(groups[1].items),['members'])
})

test('administrator menus expose business reports and retain distinct settings destinations', () => {
  for (const role of ['manager','merchant']) {
    const groups = groupsForRole(role)
    const sharedGroups = ['daily','members','reports','settings']
    assert.deepEqual(ids(groups),role === 'merchant' ? [...sharedGroups,'merchant'] : sharedGroups)
    const settings = groups.find(g=>g.id === 'settings')
    assert.equal(groups.find(g=>g.id === 'daily').items[0].id,'dashboard')
    assert.equal(groups.find(g=>g.id === 'daily').items.at(-1).id,'closures')
    assert.equal(app.pages[0],'pages/customer-home/index')
    assert.equal(groups[0].items[0].url,'/pages/dashboard/index')
    assert.equal(groups.find(g=>g.id === 'reports').items[0].id,'report')
    assert.deepEqual(ids(settings.items),['homeSettings','storeSkin','courts','coaches','courses','staff','ruleView'])
    if (role === 'merchant') {
      const merchant = groups.find(g=>g.id === 'merchant')
      assert.equal(merchant.title,'商户管理')
      assert.deepEqual(ids(merchant.items),['store','merchantProfile','rules','people','skins','merchantReport','merchantAudit'])
      assert.ok(fs.existsSync(path.join(root,'assets/nav-merchant.svg')))
    }
  }
})

test('every menu destination is registered and routes to its intended group and subpage', t => {
  const registered = new Set(app.pages.map(p=>'/'+p))
  const definitions = new Map()
  // Run the shared-page onLoad handlers just as WeChat does for query-string destinations.
  let loading
  global.Page = definition => definitions.set(loading,definition)
  global.wx = {setNavigationBarTitle() {}}
  t.after(() => { delete global.Page; delete global.wx })
  for (const p of ['/pages/activities/index','/pages/management/index']) {
    loading = p
    require(path.join(root,p+'.js'))
  }
  const groups = groupsForRole('merchant')
  const destinations = new Set()
  for (const group of groups) {
    for (const item of group.items) {
      const route = new URL(item.url,'https://miniprogram.local')
      assert.ok(registered.has(route.pathname),item.url)
      assert.ok(!destinations.has(item.url),'Duplicate destination ' + item.url)
      destinations.add(item.url)
      for (const extension of ['.js','.wxml']) assert.ok(fs.existsSync(path.join(root,route.pathname+extension)),item.url)
      const definition = definitions.get(route.pathname)
      if (!definition) continue
      const state = {data:{...definition.data},setData(change){Object.assign(this.data,change)}}
      definition.onLoad.call(state,Object.fromEntries(route.searchParams))
      if (route.pathname === '/pages/activities/index') {
        assert.equal(group.id,'daily')
        assert.equal(state.data.section,item.id === 'trials' ? 'trial' : 'activities')
      } else {
        assert.equal(state.data.section,group.id)
        assert.equal(state.data.tab,item.id)
        assert.equal(state.data.pageTitle,item.title)
      }
    }
  }
})

test('商户管理员从页头进入商户功能并返回门店概览，其他岗位没有该入口', t => {
  const api = require('../miniprogram/utils/api')
  const session = {actor:{role:'merchant'},stores:[{id:'a',name:'A 店'}],storeId:'a'}
  t.mock.method(api,'session',()=>session)
  const visited = []
  global.getCurrentPages = () => []
  global.wx = {reLaunch({url,complete}) { visited.push(url); complete() }}
  t.after(() => { delete global.getCurrentPages; delete global.wx })
  const shell = createShell('daily','dashboard')
  const navigate = (group,item) => shell.navigate({currentTarget:{dataset:{group,item}}})
  shell.syncSession()
  assert.equal(shell.data.merchantGroup.title,'商户管理')
  assert.deepEqual(ids(shell.data.groups),['daily','members','reports','settings'])
  navigate('merchant')
  assert.equal(visited.pop(),'/pages/management/index?section=merchant&tab=store')
  shell.setData({active:'merchant',current:'store'})
  shell.syncSession()
  assert.equal(shell.data.merchantView,true)
  assert.deepEqual(ids(shell.data.items),['store','merchantProfile','rules','people','skins','merchantReport','merchantAudit'])
  for (const item of shell.data.items) {
    navigate('merchant',item.id)
    assert.equal(visited.pop(),item.url)
  }
  navigate('daily')
  assert.equal(visited.pop(),'/pages/dashboard/index')
  assert.equal(session.storeId,'a')
  for (const role of ['manager','desk']) {
    session.actor.role = role
    shell.syncSession()
    assert.equal(shell.data.merchantGroup,null)
    assert.equal(shell.data.merchantView,false)
    navigate('merchant')
    assert.equal(visited.length,0)
  }
})

test('switching stores from an order or checkout discards old-store details and waits for ongoing work', t => {
  const api = require('../miniprogram/utils/api')
  const session = {actor:{role:'merchant'},stores:[{id:'a',name:'A 店'},{id:'b',name:'B 店'}],storeId:'a'}
  t.mock.method(api,'session',()=>session)
  t.mock.method(api,'selectStore',id=>{ session.storeId = id })
  let currentPage
  const navigations = []
  global.getCurrentPages = () => [currentPage]
  global.wx = {
    reLaunch({url,complete}) { navigations.push(url); complete() },
    showToast() {}
  }
  t.after(() => { delete global.getCurrentPages; delete global.wx })
  for (const [page,params,flag,expected] of [
    ['orders',{id:'order-a'},'busy','/pages/orders/index'],
    ['checkout',{courtId:'court-a',date:'2026-12-01',start:'15:30'},'working','/pages/calendar/index']
  ]) {
    session.storeId = 'a'
    currentPage = {route:'pages/'+page+'/index',options:params,data:{[flag]:true}}
    const markup = fs.readFileSync(path.join(root,currentPage.route+'.wxml'),'utf8')
    const current = markup.match(/<ops-shell\b[^>]*\bcurrent="([^"]+)"/)[1]
    const shell = createShell('daily',current)
    shell.syncSession()
    const count = navigations.length
    shell.changeStore({detail:{value:'1'}})
    assert.equal(session.storeId,'a')
    assert.equal(navigations.length,count)
    currentPage.data[flag] = false
    shell.changeStore({detail:{value:'1'}})
    assert.equal(session.storeId,'b')
    assert.deepEqual(navigations.slice(count),[expected])
  }
})

test('在门店皮肤中切店进入目标门店的皮肤页', t => {
  const api = require('../miniprogram/utils/api')
  const session = {actor:{role:'merchant'},stores:[{id:'a',name:'A 店'},{id:'b',name:'B 店'}],storeId:'a'}
  t.mock.method(api,'session',()=>session)
  t.mock.method(api,'selectStore',id=>{ session.storeId = id })
  const visited = []
  global.getCurrentPages = () => [{route:'pages/skins/index',data:{busy:false}}]
  global.wx = {reLaunch({url,complete}) { visited.push(url); complete() }}
  t.after(() => { delete global.getCurrentPages; delete global.wx })
  const page = fs.readFileSync(path.join(root,'pages/skins/index.wxml'),'utf8')
  assert.ok(page.includes("current=\"{{library ? 'skins' : 'storeSkin'}}\""))
  const shell = createShell('settings','storeSkin')
  shell.syncSession()
  shell.navigate({currentTarget:{dataset:{group:'settings',item:'storeSkin'}}})
  shell.changeStore({detail:{value:'1'}})
  assert.equal(session.storeId,'b')
  assert.deepEqual(visited,['/pages/skins/index?mode=store','/pages/skins/index?mode=store'])
})
