const test = require('node:test')
const assert = require('node:assert/strict')
const {makeHarness} = require('./support')
const {createService} = require('../cloudfunctions/ops/service')
const {readOverview} = require('../miniprogram/pages/dashboard/overview')
const api = require('../miniprogram/utils/api')

const date = '2026-12-02'
const now = Date.parse(date + 'T09:00:00+08:00')
const legacyDomains = ['system','booking','activities','management'].map(name => require('../cloudfunctions/ops/' + name))

test('legacy read-only actions produce the same current-store overview for each role', async t => {
  t.mock.method(Date, 'now', () => now)
  const h = makeHarness({
    staff:[{id:'desk', role:'desk', storeId:'a'}, {id:'manager', role:'manager', storeId:'a'}],
    courts:[{id:'court', storeId:'a', number:'1', name:'一号场', open:'09:00', close:'14:00'}],
    prices:[{id:'price', storeId:'a', start:'09:00', end:'13:00', price:1000}],
    coaches:[{id:'coach', name:'教练', storeIds:['a']}],
    ledger:[{id:'elsewhere', storeId:'b', day:date, kind:'offline', amount:7000}]
  }, {now})
  const common = {date, courtId:'court'}
  await h.run('booking.create', {...common, start:'10:00', end:'11:00', guestName:'顾客', method:'cash', received:2000})
  await h.run('activities.create', {...common, start:'11:00', end:'12:00', kind:'open', title:'畅打', capacity:5, fee:0})
  await h.run('activities.createTrial', {...common, start:'12:00', end:'12:30', coachId:'coach', guestName:'访客', received:0})
  await h.run('booking.block', {...common, start:'12:30', end:'13:00', reason:'维护'})

  const storage = {db:h.db}
  const current = createService(storage, {clock:() => now})
  const legacy = createService(storage, {clock:() => now, domains:legacyDomains})
  let session
  let onlyTotal
  t.mock.method(api, 'session', () => session)
  for (const actorId of ['owner','manager','desk']) {
    session = {...await current(actorId, {action:'session.open'}), storeId:'a'}
    const calls = []
    let dispatch = current
    const mockCall = t.mock.method(api, 'call', async (action, payload, {storeId}) => {
      calls.push(action)
      assert.equal(storeId, 'a')
      try {
        const result = await dispatch(actorId, {action, payload, storeId})
        if (onlyTotal && action === 'dashboard.overview') delete result.activityCounts
        return result
      } catch (err) {
        err.definitive = true
        throw err
      }
    })
    const direct = await readOverview(session)
    assert.deepEqual(calls, ['dashboard.overview'])
    calls.length = 0
    onlyTotal = true
    assert.deepEqual(await readOverview(session), direct)
    assert.deepEqual(calls,['dashboard.overview','activities.list'])
    onlyTotal = false
    calls.length = 0
    dispatch = legacy
    const compatible = await readOverview(session)
    assert.deepEqual(compatible, direct)
    assert.equal(calls.includes('booking.report'), actorId !== 'desk')
    assert.deepEqual([compatible.bookings, compatible.activities, compatible.trials], [1,1,1])
    assert.equal(compatible.finance?.received ?? null, actorId === 'desk' ? null : 2000)
    mockCall.mock.restore()
  }
})

test('permission, connection and retryable errors never trigger compatibility queries', async t => {
  const session = {storeId:'a', today:date, actor:{role:'manager'}}
  t.mock.method(api, 'session', () => session)
  for (const error of [
    Object.assign(new Error('没有此门店的权限'), {definitive:true}),
    new Error('未能连接云工作台'),
    Object.assign(new Error('未知操作'), {definitive:false})
  ]) {
    const calls = []
    const stub = t.mock.method(api, 'call', async action => {
      calls.push(action)
      throw error
    })
    await assert.rejects(readOverview(session), err => err === error)
    assert.deepEqual(calls, ['dashboard.overview'])
    stub.mock.restore()
  }
})
