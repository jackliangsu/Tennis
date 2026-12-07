const test = require('node:test')
const assert = require('node:assert/strict')
const api = require('../miniprogram/utils/api')

const date = '2027-01-15'
const store = {id:'east', name:'东馆'}
const session = {actor:{role:'merchant'}, stores:[store], storeId:store.id}
const definitions = new Map()

function page(name) {
  if (!definitions.has(name)) {
    global.Page = definition => definitions.set(name, definition)
    try { require('../miniprogram/pages/' + name + '/index') }
    finally { delete global.Page }
  }
  const definition = definitions.get(name)
  return {...definition, data:{...definition.data}, setData(change) {
    for (const [path, value] of Object.entries(change)) {
      const keys = path.split('.')
      const last = keys.pop()
      keys.reduce((parent, key) => parent[key], this.data)[last] = value
    }
  }}
}

function signedIn(t) {
  t.mock.method(api, 'open', async () => session)
  t.mock.method(api, 'session', () => session)
}

test('场地日历的占用格仅显示业务类型，场次名称和场地名称都不作为标签', async t => {
  const kinds = ['booking','group','open','event','trial','lesson','unknown']
  const slots = kinds.map((kind,i)=>({kind,status:'occupied',title:'江畔一号场周末活动',start:(10+i)+':00',refId:'id'+i}))
  slots.push({status:'free',start:'17:00',price:4000},
    {status:'held',kind:'event',start:'18:00',title:'已锁定的预约'}, {status:'blocked',kind:'booking',start:'19:00',title:'受停场影响的活动'})
  t.mock.method(api,'call',async () => ({courts:[{id:'c1',name:'江畔一号场',slots}]}))
  const calendar = page('calendar')
  calendar.setData({date:'2099-01-01'})
  await calendar.refresh()
  assert.deepEqual(calendar.data.rows.map(r=>r.cells[0].label),[
    '订场','团课','畅打','赛事','体验课','正式私教课','已占用','¥40','待支付','停用'])
  const colors = ['booking','group','open','event','trial','lesson','other']
  assert.deepEqual(calendar.data.rows.map(r=>r.cells[0].occupancyKind), [...colors,'','',''])
  assert.deepEqual(calendar.data.kindLegend.map(k=>k.id), colors)
  assert.deepEqual(calendar.data.counts,{free:1,occupied:7,blocked:1,held:1})
  slots.splice(0,7)
  await calendar.refresh()
  assert.deepEqual(calendar.data.kindLegend,[])
})

test('临时停场独立页面按店按日登记、查看受影响场次及解除，前台仅可查看', async t => {
  let current = {...session, actor:{id:'manager',role:'manager',storeId:store.id}}
  t.mock.method(api,'open',async () => current)
  t.mock.method(api,'session',() => current)
  const now = Date.parse(date+'T07:00:00+08:00')
  const court = {id:'court-a',storeId:store.id,name:'一号场',number:'01',open:'08:00',close:'11:00'}
  const late = {...court,id:'court-b',name:'二号场',number:'02',open:'12:00',close:'14:00'}
  const h = require('./support').makeHarness({courts:[court,late]}, {storeId:store.id,now})
  const run = (action,payload,options) => h.run(action,payload,{...options,actor:current.actor})
  t.mock.method(api,'call',run)
  const occupied = await run('activities.create',{kind:'open',title:'午间畅打',courtId:late.id,date,start:'12:30',end:'13:30',capacity:4,fee:1000})
  let approved = false, destination
  global.wx = {showModal(o) {if (o.success) o.success({confirm:approved})}, navigateTo(o) {destination=o.url}}
  t.after(() => {delete global.wx})
  const closures = page('closures')
  closures.onLoad({date})
  await closures.onShow()
  closures.toggleForm()
  closures.changeCourt({detail:{value:1}})
  closures.changeStart({detail:{value:1}})
  assert.deepEqual(closures.data.ends,['13:00','13:30','14:00'])
  closures.setData({reason:'维修',endIndex:1})
  await closures.block()
  assert.deepEqual(await h.db.list('closures'),[])
  approved = true
  await closures.block()
  const [record] = closures.data.closures
  assert.deepEqual([record.courtName,record.start,record.end,record.status],['二号场','12:30','13:30','blocked'])
  assert.equal(record.affected[0].id,occupied.id)
  closures.affected({currentTarget:{dataset:record.affected[0]}})
  assert.ok(destination.includes('id='+occupied.id))
  const manager = current
  current = {...session,actor:{id:'desk',role:'desk',storeId:store.id}}
  await closures.onShow()
  closures.toggleForm()
  assert.equal(closures.data.formOpen,false)
  assert.equal(closures.data.closures.length,1)
  const event = {currentTarget:{dataset:{id:record.id}}}
  await closures.unblock(event)
  assert.equal((await h.db.get('closures',record.id)).status,'blocked')
  current = manager
  await closures.onShow()
  await closures.unblock(event)
  assert.equal(closures.data.closures[0].status,'released')
  const schedule = await run('booking.calendar',{date})
  assert.equal(schedule.courts[1].slots[1].status,'occupied')
  await closures.changeDate({detail:{value:'2027-01-16'}})
  assert.deepEqual(closures.data.closures,[])
  current = {...session,storeId:'west'}
  await closures.changeDate({detail:{value:date}})
  assert.deepEqual(closures.data.closures,[])
})

test('发布活动先选连续空闲时段，取消不建场次，遇到冲突可保留表单重选', async t => {
  signedIn(t)
  const now = Date.parse(date + 'T08:45:00+08:00')
  t.mock.method(Date, 'now', () => now)
  const court = {id:'court-1',name:'一号场',number:'01',storeId:store.id,open:'08:30',close:'11:00'}
  const h = require('./support').makeHarness({courts:[court]}, {storeId:store.id, now})
  t.mock.method(api,'call',(action,payload) => h.run(action,payload))
  const block = (start,end) => h.run('booking.block',{courtId:court.id,date,start,end,reason:'维护'})
  await block('10:00','10:30')
  let route, message
  global.wx = {navigateTo(options) {route = options}, navigateBack() {}, showToast() {},
    showModal(options) {message = options.content}, setNavigationBarTitle() {}}
  t.after(() => {delete global.wx})
  const activities = page('activities')
  activities.onLoad({section:'activities',date})
  await activities.onShow()
  const tap = dataset => ({currentTarget:{dataset}})
  async function openCalendar() {
    const calendar = page('calendar')
    const url = new URL(route.url,'https://miniprogram.local')
    assert.equal(url.pathname, '/pages/calendar/index')
    calendar.onLoad(Object.fromEntries(url.searchParams))
    calendar.getOpenerEventChannel = () => ({emit:(name,slot) => route.events[name](slot)})
    await calendar.connect()
    return calendar
  }
  activities.openEditor(tap({type:'create'}))
  const cancelled = await openCalendar()
  cancelled.slot(tap({row:1,col:0}))
  cancelled.cancelSelection()
  assert.equal(activities.data.editor,'')
  activities.openEditor(tap({type:'create'}))
  const calendar = await openCalendar()
  assert.deepEqual(calendar.data.rows.map(r => r.cells[0].status), ['closed','free','free','blocked','free'])
  calendar.slot(tap({row:3,col:0}))
  assert.equal(calendar.data.selection,null)
  calendar.slot(tap({row:1,col:0}))
  assert.deepEqual(calendar.data.ends,['09:30','10:00'])
  calendar.changeActivityEnd({detail:{value:1}})
  calendar.confirmActivitySlot()
  await activities.onShow()
  const form = activities.data.form
  assert.deepEqual([activities.data.editor,form.date,form.courtName,form.start,form.end],['create',date,court.name,'09:00','10:00'])
  activities.setData({'form.kind':'open','form.title':'晨间畅打','form.capacity':'6','form.fee':'20'})
  await block('09:30','10:00')
  await activities.save(tap({op:'create'}))
  assert.match(message,/停用|冲突/)
  assert.deepEqual(await h.db.list('activities'),[])
  activities.selectActivitySlot()
  const retry = await openCalendar()
  retry.slot(tap({row:4,col:0}))
  retry.confirmActivitySlot()
  assert.equal(activities.data.form.title,'晨间畅打')
  await activities.save(tap({op:'create'}))
  const [published] = await h.db.list('activities')
  assert.deepEqual([published.kind,published.courtId,published.start,published.end,published.fee],['open',court.id,'10:30','11:00',2000])
  assert.equal(activities.data.activities[0].id,published.id)
  const ordinary = page('calendar')
  ordinary.onLoad({date})
  await ordinary.connect()
  assert.equal(ordinary.data.rows[4].cells[0].status,'occupied')
  assert.equal(ordinary.data.rows[1].cells[0].label,'未定价')
})

test('门店前台页面只列出本店前台，编辑时只提交姓名、OpenID 和启用状态', async t => {
  signedIn(t)
  const staff = [
    {id:'clerk', name:'王前台', role:'desk', storeId:store.id, enabled:true},
    {id:'manager', role:'manager', storeId:store.id}, {id:'other', role:'desk', storeId:'west'}
  ]
  const calls = t.mock.method(api, 'call', async () => ({store,staff}))
  global.wx = {setNavigationBarTitle() {}, pageScrollTo() {}, showToast() {}}
  t.after(() => { delete global.wx })
  const management = page('management')
  management.onLoad({section:'settings',tab:'staff'})
  await management.onShow()
  assert.equal(management.data.pageTitle, '门店前台')
  assert.deepEqual(management.data.cfg.staff.map(s => s.id), ['clerk'])
  const open = type => management.openForm({currentTarget:{dataset:{type, from:'staff', id:'clerk'}}})
  open('saveAdmin')
  assert.equal(management.data.form, null)
  open('saveDesk')
  assert.deepEqual(management.data.form.fields.map(f => f.key), ['openid','name','enabled'])
  await management.submitForm()
  assert.deepEqual(calls.mock.calls[1].arguments, ['management.saveDesk',{openid:'clerk', name:'王前台', enabled:true}])
})

test('管理授权页面只列出商户及本店管理员，授权表单只提供两个管理角色', async t => {
  signedIn(t)
  const staff = [
    {id:'owner',role:'merchant'}, {id:'manager',role:'manager',storeId:store.id,name:'店长',enabled:true},
    {id:'other',role:'manager',storeId:'west'}, {id:'clerk',role:'desk',storeId:store.id}
  ]
  const calls = t.mock.method(api, 'call', async () => ({store,staff}))
  global.wx = {setNavigationBarTitle() {}, pageScrollTo() {}, showToast() {}}
  t.after(() => { delete global.wx })
  const management = page('management')
  management.onLoad({section:'merchant',tab:'people'})
  await management.onShow()
  assert.equal(management.data.pageTitle, '管理授权')
  assert.deepEqual(management.data.cfg.staff.map(s => s.id), ['owner','manager'])
  management.openForm({currentTarget:{dataset:{type:'saveAdmin', from:'staff', id:'manager'}}})
  const role = management.data.form.fields.find(field => field.key === 'role')
  assert.deepEqual(role.options.map(o => o.id), ['merchant','manager'])
  assert.equal(role.value, 'manager')
  const binding = management.data.form.fields.find(f => f.key === 'storeId')
  assert.equal(binding.hidden, false)
  assert.equal(binding.options[binding.index].id, store.id)
  await management.submitForm()
  assert.deepEqual(calls.mock.calls[1].arguments, ['management.saveAdmin',{openid:'manager',name:'店长',role:'manager',storeId:store.id,enabled:true},{storeId:store.id}])
})

test('从东馆授权时可选择西馆，门店管理员必须选店，切回商户管理员不提交门店', async t => {
  const current = {...session, stores:[store,{id:'west',name:'西馆'}]}
  t.mock.method(api, 'open', async () => current)
  t.mock.method(api, 'session', () => current)
  const saves = []
  t.mock.method(api, 'call', async (action, payload, options) => {
    if (action === 'management.config') return {store,staff:[]}
    saves.push({payload,options})
  })
  global.wx = {setNavigationBarTitle() {}, pageScrollTo() {}, showToast() {}}
  t.after(() => { delete global.wx })
  const management = page('management')
  management.onLoad({section:'merchant',tab:'people'})
  await management.onShow()
  function change(key, value) {
    const index = management.data.form.fields.findIndex(f => f.key === key)
    management.updateField({currentTarget:{dataset:{index}},detail:{value}})
  }
  function start() {
    management.openForm({currentTarget:{dataset:{type:'saveAdmin'}}})
    change('openid','staff-id')
    change('name','林老师')
    change('role',1)
  }
  start()
  const binding = management.data.form.fields.find(f => f.key === 'storeId')
  assert.equal(binding.hidden,false)
  assert.equal(binding.value,'')
  await management.submitForm()
  assert.match(management.data.error,/所属门店/)
  assert.equal(saves.length,0)
  change('storeId',binding.options.findIndex(s => s.id === 'west'))
  await management.submitForm()
  assert.equal(saves[0].payload.storeId,'west')
  assert.deepEqual(saves[0].options,{storeId:'west'})
  start()
  change('storeId',1)
  change('role',0)
  assert.equal(management.data.form.fields.find(f => f.key === 'storeId').hidden,true)
  await management.submitForm()
  assert.equal(saves[1].payload.role,'merchant')
  assert.ok(!Object.hasOwn(saves[1].payload,'storeId'))
})

test('门店管理员可直达门店前台，岗位变更为前台后返回页面会隐藏名单并退出', async t => {
  let current = {...session, actor:{id:'employee',role:'manager'}}
  t.mock.method(api, 'open', async () => current)
  t.mock.method(api, 'session', () => current)
  const query = t.mock.method(api, 'call', async () => ({store,staff:[{id:'clerk',role:'desk',storeId:store.id}]}))
  const redirects = []
  global.wx = {setNavigationBarTitle() {}, redirectTo({url}) { redirects.push(url) }}
  t.after(() => { delete global.wx })
  const management = page('management')
  management.onLoad({section:'settings', tab:'staff'})
  await management.onShow()
  assert.equal(management.data.admin, true)
  assert.equal(management.data.cfg.staff.length, 1)

  current = {...current, actor:{id:'employee',role:'desk'}}
  const returning = management.onShow()
  assert.equal(management.data.admin, false)
  assert.equal(management.data.cfg, null)
  await returning
  assert.deepEqual(redirects, ['/pages/management/index?section=members'])
  assert.equal(query.mock.callCount(), 1)
})

test('门店管理再次打开时按最新岗位授权，旧设置链接也受限', async t => {
  let current = session
  t.mock.method(api, 'open', async () => current)
  t.mock.method(api, 'session', () => current)
  const query = t.mock.method(api, 'call', async () => ({staff:[], store}))
  const redirects = []
  global.wx = {
    redirectTo({url}) { redirects.push(url) },
    setNavigationBarTitle() {},
    pageScrollTo() {}
  }
  t.after(() => { delete global.wx })
  const management = page('management')
  management.onLoad({section:'settings', tab:'store'})
  await management.onShow()
  assert.equal(management.data.pageTitle, '门店管理')
  assert.deepEqual(management.data.stores, [store])
  management.openForm({currentTarget:{dataset:{type:'saveStore', from:'stores', id:store.id}}})
  assert.equal(management.data.form.context.id, store.id)
  assert.deepEqual(redirects, [])

  for (const [role, target] of [['manager', '/pages/courts/index'], ['desk', '/pages/management/index?section=members']]) {
    current = {...session, actor:{role}}
    for (const link of [{section:'settings', tab:'store'}, {section:'settings', tab:'audit'}, {section:'settings'}, {tab:'settings'},
      ...['store','merchantProfile','rules','people','merchantAudit'].map(tab=>({section:'merchant',tab}))]) {
      management.onLoad(link)
      await management.onShow()
      assert.equal(redirects.pop(), target)
      assert.equal(management.data.merchant, false)
      assert.deepEqual(management.data.stores, [])
      assert.equal(management.data.form, null)
      assert.equal(management.data.cfg, null)
    }
  }
  assert.equal(query.mock.callCount(), 1)
})

test('旧日志链接打开统一商户入口，默认查询全部，筛选门店或日期后从第一页开始', async t => {
  signedIn(t)
  global.wx = {setNavigationBarTitle() {}}
  t.after(() => { delete global.wx })
  const calls = t.mock.method(api, 'call', async (action, filter) => {
    assert.equal(action, 'management.merchantAudit')
    if (filter.targetStoreId || filter.afterId) return []
    return Array.from({length:50}, (_, i) => ({
      id:'log-' + i, createdAt:i, action:'booking.create', storeId:store.id, scope:'store'
    }))
  })
  const management = page('management')
  management.onLoad({section:'settings', tab:'audit'})
  await management.onShow()
  assert.deepEqual([management.data.section,management.data.tab], ['merchant','merchantAudit'])
  const first = {day:management.data.auditDay, afterId:'', targetStoreId:'', merchantOnly:false}
  assert.deepEqual(calls.mock.calls[0].arguments[1], first)
  assert.equal(management.data.moreLogs, true)
  await management.moreLogs()
  assert.deepEqual(calls.mock.calls[1].arguments[1], {...first, afterId:'log-49'})
  await management.changeAuditFilter({detail:{value:'2'}})
  assert.deepEqual(calls.mock.calls[2].arguments[1], {...first, targetStoreId:store.id})
  assert.deepEqual(management.data.logs, [])
  await management.changeAuditFilter({detail:{value:'1'}})
  await management.changeAuditDay({detail:{value:date}})
  assert.deepEqual(calls.mock.calls[4].arguments[1], {...first, day:date, merchantOnly:true})
})

test('门店列表按选中的门店启停，取消确认后保持原状，全部停用后仍可启用', async t => {
  const west = {id:'west', name:'西馆'}
  const current = {...session, stores:[{...store, enabled:false}, west]}
  t.mock.method(api, 'open', async () => current)
  t.mock.method(api, 'session', () => current)
  const actions = []
  t.mock.method(api, 'call', async (action, payload, scope) => {
    if (action === 'management.config') return {store:current.stores[0], staff:[]}
    actions.push([action, scope.storeId])
    current.stores = current.stores.map(s => s.id === scope.storeId ? {...s, enabled:action === 'management.enableStore'} : s)
  })
  let confirmed = false
  global.wx = {
    setNavigationBarTitle() {}, showToast() {},
    showModal({content,success}) { assert.match(content, /西馆/); success({confirm:confirmed}) }
  }
  t.after(() => { delete global.wx })
  const management = page('management')
  management.onLoad({section:'settings', tab:'store'})
  await management.onShow()
  const event = {currentTarget:{dataset:{id:west.id}}}
  await management.changeStoreStatus(event)
  assert.deepEqual(actions, [])
  confirmed = true
  await management.changeStoreStatus(event)
  assert.ok(management.data.stores.every(s => s.enabled === false))
  await management.changeStoreStatus(event)
  assert.deepEqual(actions, [['management.disableStore', west.id], ['management.enableStore', west.id]])
  assert.equal(management.data.stores[1].enabled, true)
  assert.equal(management.data.storeId, store.id)
})

test('an existing order detail link can still find an order from another day', async t => {
  signedIn(t)
  const id = 'order-on-another-day'
  const query = t.mock.method(api, 'call', async () => [{id, business:'booking', status:'confirmed'}])
  const orders = page('orders')
  orders.onLoad({id})
  await orders.onShow()
  assert.deepEqual(query.mock.calls[0].arguments, [
    'booking.orders', {date:'', business:'', status:'', keyword:id}
  ])
  assert.equal(orders.data.selected, id)
})

test('dashboard links open the same day, store and confirmed booking subset shown on the panel', async t => {
  signedIn(t)
  let destination
  global.wx = {setNavigationBarTitle() {}, navigateTo({url}) { destination = new URL(url, 'https://miniprogram.local') }}
  t.after(() => { delete global.wx })
  const results = {
    'dashboard.overview':{
      storeId:store.id, date, updatedAt:Date.parse(date+'T04:15:00Z'),
      slots:{available:0, occupied:0, held:0, blocked:0, unavailable:0}, courts:[],
      bookings:0, activities:3, activityCounts:{group:2,open:1,event:0}, trials:0, finance:{received:0, balance:0, refund:0}
    },
    'booking.calendar':{courts:[]}, 'booking.orders':[],
    'activities.options':{courts:[],coaches:[]},
    'activities.list':[
      {kind:'group',status:'open'}, {kind:'group',status:'open'}, {kind:'open',status:'open'},
      {kind:'group',status:'cancelled'}, {kind:'event',status:'closing'}
    ],
    'booking.report':{entries:[], totals:{}}
  }
  const query = t.mock.method(api, 'call', async action => {
    assert.ok(Object.hasOwn(results, action), action)
    return results[action]
  })
  const dashboard = page('dashboard')
  t.after(() => dashboard.onUnload())
  await dashboard.onShow()

  function follow(target, name) {
    destination = null
    dashboard.openSection({currentTarget:{dataset:{target}}})
    assert.equal(destination.pathname, '/pages/' + name + '/index')
    const next = page(name)
    next.onLoad(Object.fromEntries(destination.searchParams))
    assert.equal(next.data.date, date)
    return next
  }
  for (const [id, name, count] of [['group','团课',2], ['open','畅打',1], ['event','赛事',0]]) {
    const service = dashboard.data.overview.services.find(item => item.id === id)
    assert.deepEqual(service,{id,name,count,unit:'场'})
    const next = follow(id,'activities')
    await next.onShow()
    assert.equal(next.data.listTitle,name+'场次')
    assert.equal(next.data.activities.length,count)
    assert.ok(next.data.activities.every(row => row.kind === id && row.status === 'open'))
  }
  const orders = follow('bookings','orders')
  await orders.onShow()
  assert.deepEqual(query.mock.calls.at(-1).arguments, [
    'booking.orders', {date, business:'booking', status:'confirmed', keyword:''}
  ])
  const calendar = follow('calendar','calendar')
  await calendar.connect()
  assert.deepEqual(query.mock.calls.at(-1).arguments, ['booking.calendar', {date}])
  const report = follow('report','report')
  await report.onShow()
  assert.deepEqual(query.mock.calls.at(-1).arguments, [
    'booking.report', {date, allStores:false, business:'', method:''}, {storeId:store.id}
  ])
})

test('an unbound employee can copy their OpenID from the staff dashboard without requesting store data', async t => {
  const identity = {actor:null, stores:[], openid:'unbound-account', canBootstrap:false}
  t.mock.method(api,'open',async () => identity)
  t.mock.method(api,'session',() => identity)
  const query = t.mock.method(api,'call')
  let copied, redirected
  global.wx = {
    setClipboardData({data}) { copied = data },
    reLaunch({url}) { redirected = url }
  }
  t.after(() => { delete global.wx })
  const dashboard = page('dashboard')
  t.after(() => dashboard.onUnload())
  await dashboard.onShow()
  assert.equal(dashboard.data.actor,null)
  assert.equal(dashboard.data.overview,null)
  assert.equal(dashboard.data.canBootstrap,false)
  dashboard.copyId()
  assert.equal(copied,identity.openid)
  assert.equal(query.mock.callCount(),0)
  assert.equal(require('../miniprogram/utils/ui').protectedPage(),false)
  assert.equal(redirected,'/pages/dashboard/index')
})

test('本店管理员从教练列表启停，放弃停用后仍可排课，停用后仍可按教练筛选体验课', async t => {
  const {makeHarness} = require('./support')
  const coach = {id:'trainer',name:'林教练',storeId:store.id}
  const current = {...session,actor:{id:'manager',role:'manager',storeId:store.id}}
  const h = makeHarness({stores:[store],coaches:[coach]})
  t.mock.method(api,'open',async()=>current)
  t.mock.method(api,'session',()=>current)
  t.mock.method(api,'call',(action,p,opts)=>h.run(action,p,{...opts,actor:current.actor}))
  let confirmed = false
  global.wx = {setNavigationBarTitle(){},showToast(){},showModal({content,success}){
    assert.match(content,/林教练.*已排的私教和团课/)
    success({confirm:confirmed})
  }}
  t.after(()=>{delete global.wx})
  const management = page('management')
  management.onLoad({section:'settings',tab:'coaches'})
  await management.onShow()
  const event = {currentTarget:{dataset:{id:coach.id}}}
  await management.changeCoachStatus(event)
  assert.equal(management.data.cfg.coaches[0].enabled,true)
  confirmed = true
  await management.changeCoachStatus(event)
  assert.equal(management.data.cfg.coaches[0].enabled,false)
  const activities = page('activities')
  activities.onLoad({section:'trial',date})
  await activities.onShow()
  assert.deepEqual(activities.data.coaches,[])
  assert.equal(activities.data.filterCoaches[1].id,coach.id)
  await management.changeCoachStatus(event)
  await activities.onShow()
  assert.equal(activities.data.coaches[0].id,coach.id)
})
