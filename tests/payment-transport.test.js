const test = require('node:test')
const assert = require('node:assert/strict')
const api = require('../miniprogram/utils/api')

test('offline receipts keep the same wire method and request ID when retried against a new cloud version', async t => {
  const storage = new Map()
  const writes = []
  const calls = []
  global.wx = {
    getStorageSync:key => storage.get(key),
    setStorageSync:(key, value) => storage.set(key, value),
    cloud:{async callFunction({data}) {
      calls.push(data)
      if (data.action === 'session.open') {
        return {result:{ok:true, data:{openid:'staff', actor:{role:'manager'}, stores:[{id:'east'}]}}}
      }
      if (data.action === 'booking.create') {
        if (!writes.includes(data.requestId)) writes.push(data.requestId)
        if (calls.filter(call => call.action === 'booking.create').length === 1) throw new Error('response lost')
      }
      return {result:{ok:true, data:{}}}
    }}
  }
  t.after(() => { delete global.wx })
  await api.open()
  const sale = {method:'offline', received:9000}
  await assert.rejects(api.call('booking.create',sale), /连接/)
  await api.call('booking.create',sale)
  const attempts = calls.filter(call => call.action === 'booking.create')
  assert.equal(attempts.length,2)
  assert.deepEqual(attempts[0],attempts[1])
  assert.equal(attempts[0].payload.method,'other')
  assert.equal(sale.method,'offline')
  assert.equal(writes.length,1)

  for (const action of ['activities.enroll','activities.createTrial','management.adjustBalance','management.setMembership','management.grant']) {
    await api.call(action,sale)
    assert.equal(calls.at(-1).payload.method,'other',action)
  }
  await api.call('booking.create',{method:'balance', memberId:'m'})
  assert.equal(calls.at(-1).payload.method,'balance')
  await api.call('booking.report',{method:'offline'})
  assert.equal(calls.at(-1).payload.method,'offline')
})
