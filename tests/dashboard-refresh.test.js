const test = require('node:test')
const assert = require('node:assert/strict')
const {setImmediate: settle} = require('node:timers/promises')
const api = require('../miniprogram/utils/api')

let definition
global.Page = value => { definition = value }
try { require('../miniprogram/pages/dashboard/index') }
finally { delete global.Page }

function dashboard(t) {
  t.mock.timers.enable({apis:['setInterval', 'setTimeout']})
  const page = {...definition, data:{...definition.data}, setData(values) { Object.assign(this.data, values) }}
  t.after(() => page.onUnload())
  const date = '2026-11-24'
  const state = {session:{openid:'user', actor:{role:'merchant'}, storeId:'east', today:date}}
  state.open = t.mock.method(api, 'open', async () => state.session)
  t.mock.method(api, 'session', () => state.session)
  state.overview = {
    date, storeId:'east', updatedAt:Date.parse(date + 'T09:00:00+08:00'), slots:{available:0, occupied:0},
    bookings:0, activities:0, trials:0, courts:[], finance:{received:9000, balance:0, refund:0}
  }
  state.query = t.mock.method(api, 'call', async action => {
    assert.equal(action, 'dashboard.overview')
    return state.overview
  })
  return {page, state, async advance(ms) { t.mock.timers.tick(ms); await settle() }}
}

test('refreshes immediately and every minute while visible, resumes immediately and stops on unload', async t => {
  const {page, state, advance} = dashboard(t)
  await page.onShow()
  assert.equal(state.query.mock.callCount(), 1)
  await advance(59999)
  assert.equal(state.query.mock.callCount(), 1)
  state.overview = {...state.overview, bookings:2}
  await advance(1)
  assert.equal(state.query.mock.callCount(), 2)
  assert.equal(page.data.overview.services[0].count, 2)

  page.onHide()
  await advance(180000)
  assert.equal(state.open.mock.callCount(), 2)
  await page.onShow()
  assert.equal(state.query.mock.callCount(), 3)
  await advance(60000)
  assert.equal(state.query.mock.callCount(), 4)
  page.onUnload()
  await advance(60000)
  assert.equal(state.open.mock.callCount(), 4)
})

test('a slow refresh is not duplicated and its result cannot repopulate a hidden page', async t => {
  const {page, state, advance} = dashboard(t)
  await page.onShow()
  let finish
  state.query.mock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await advance(60000)
  await advance(60000)
  assert.equal(state.open.mock.callCount(), 2)
  assert.equal(state.query.mock.callCount(), 2)
  page.onHide()
  const hidden = page.data.overview
  finish({...state.overview, bookings:42})
  await settle()
  assert.equal(page.data.overview, hidden)
})

test('重新进入时身份查询和概览各遇到一次 -404006，恢复前不显示红字', async t => {
  const {page, state, advance} = dashboard(t)
  state.open.mock.restore()
  const calls = [], errors = []
  global.wx = {
    getStorageSync() {},
    cloud:{async callFunction({data}) {
      calls.push(data.action)
      assert.equal(data.action,'session.open')
      if (calls.length === 1) throw {errCode:-404006,errMsg:'empty poll result base resp'}
      return {result:{ok:true,data:{...state.session,stores:[{id:'east'}]}}}
    }}
  }
  t.after(() => { delete global.wx })
  const setData = page.setData.bind(page)
  page.setData = values => { if (values.error) errors.push(values.error); setData(values) }
  state.query.mock.mockImplementationOnce(async () => { throw Object.assign(new Error('连接中断'),{retryable:true}) })
  const refresh = page.onShow()
  await settle()
  await advance(400)
  assert.equal(page.data.loading,true)
  await advance(400)
  await refresh
  assert.deepEqual(calls,['session.open','session.open'])
  assert.equal(page.data.overview.services[0].count,0)
  assert.deepEqual(errors,[])
})

test('概览持续失败可手动重连；退到后台停止等待中的重试', async t => {
  const {page, state, advance} = dashboard(t)
  state.query.mock.mockImplementation(async () => { throw Object.assign(new Error('连接失败'),{retryable:true}) })
  const refresh = page.onShow()
  await settle()
  await advance(400)
  await advance(1000)
  await refresh
  assert.equal(page.data.error,'连接失败')
  assert.equal(state.query.mock.callCount(),3)
  const retry = page.refresh()
  await settle()
  page.onHide()
  await advance(1400)
  await retry
  assert.equal(state.query.mock.callCount(),4)
  assert.equal(page.data.error,'')
})

test('refresh revokes previous financial data when the employee loses their role or access', async t => {
  const {page, state, advance} = dashboard(t)
  await page.onShow()
  assert.equal(page.data.overview.finance.received, '90.00')
  state.session = {...state.session, actor:{role:'desk'}}
  let finish
  state.query.mock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  await advance(60000)
  assert.ok(!page.data.overview?.finance)
  finish({...state.overview, finance:null})
  await settle()
  assert.equal(page.data.overview.finance, null)

  state.session = {...state.session, actor:null}
  await advance(60000)
  assert.equal(state.query.mock.callCount(), 2)
  assert.equal(page.data.overview, null)
  assert.equal(page.data.actor, null)
})

test('failed authorization hides stale financials and the next timer tick retries', async t => {
  const {page, state, advance} = dashboard(t)
  await page.onShow()
  assert.ok(page.data.overview.finance)
  state.open.mock.mockImplementationOnce(async () => { throw new Error('云服务暂不可用') })
  state.query.mock.mockImplementationOnce(async action => {
    assert.equal(action, 'session.identity')
    return {openid:state.session.openid}
  })
  await advance(60000)
  assert.equal(page.data.overview, null)
  assert.equal(page.data.error, '云服务暂不可用')
  await advance(60000)
  assert.equal(page.data.error, '')
  assert.equal(page.data.overview.finance.received, '90.00')
})
