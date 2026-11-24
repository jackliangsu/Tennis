const test = require('node:test')
const assert = require('node:assert/strict')
const api = require('../miniprogram/utils/api')
const {makeHarness} = require('./support')

test('旧云函数通过原人员接口将管理员授权到所选门店，重试复用同一请求', async t => {
  const h = makeHarness({stores:[{id:'b',name:'B店'}]})
  let role = 'merchant'
  let loseResponse = true
  const attempts = []
  const storage = new Map()
  global.wx = {
    getStorageSync: key => storage.get(key),
    setStorageSync: (key,value) => storage.set(key,value),
    cloud:{async callFunction({data}) {
      if (data.action === 'session.open') return {result:{ok:true, data:{
        openid:'operator',actor:{role},stores:[{id:'a'},{id:'b'}]
      }}}
      if (data.action !== 'management.saveStaff') return {result:{ok:false,message:'未知操作'}}
      attempts.push(data)
      const result = await h.run(data.action,data.payload,{storeId:data.storeId,requestId:data.requestId})
      if (loseResponse) { loseResponse = false; throw new Error('response lost') }
      return {result:{ok:true,data:result}}
    }}
  }
  t.after(() => { delete global.wx })
  await api.open()
  const payload = {name:'测试店长',openid:'test-manager',role:'manager',enabled:true,storeId:'b'}
  const save = () => api.call('management.saveAdmin',payload,{storeId:'b'})
  await assert.rejects(save(), /连接/)
  const manager = await save()
  assert.equal(manager.storeId,'b')
  assert.equal(manager.role,'manager')
  assert.deepEqual(attempts[0],attempts[1])
  assert.equal(attempts[0].payload.merchantScope,true)
  assert.deepEqual((await h.db.list('audit',{refId:payload.openid})).map(e => e.action),['management.saveAdmin'])
  assert.equal(api.session().storeId,'a')
  await assert.rejects(api.call('management.saveAdmin',payload,{storeId:'a'}), /所属门店/)
  await assert.rejects(api.call('management.saveAdmin',{...payload,role:'desk'}), /管理授权仅支持/)
  role = 'manager'
  await assert.rejects(save(), /商户管理员权限/)
  assert.equal(attempts.length,2)
})
