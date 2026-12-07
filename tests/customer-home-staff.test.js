const test = require('node:test')
const assert = require('node:assert/strict')
const {makeHarness,homeViewport} = require('./support')
const {createService} = require('../cloudfunctions/ops/service')
const api = require('../miniprogram/utils/api')

test('首页按当前微信账号的员工授权展示后台，授权变化和查询失败时刷新入口',async t => {
  let definition
  global.Page = value => { definition = value }
  try { require('../miniprogram/pages/customer-home/index') } finally { delete global.Page }
  const page = {...definition,data:{...definition.data},setData(p,done) { Object.assign(this.data,p); done?.() }}
  const {db} = makeHarness()
  const dispatch = createService({db})
  let openid = 'visitor'
  global.wx = {...homeViewport(),getStorageSync() {},setNavigationBarTitle() {},setStorageSync() {},removeStorageSync() {}}
  t.after(() => { delete global.wx })
  const request = t.mock.method(api,'call',(action,payload,{storeId}) => dispatch(openid,{action,payload,storeId}))
  page.onLoad({})
  await page.onShow()
  assert.equal(page.data.canOpenOps,false)
  for (const role of ['merchant','manager','desk']) {
    openid = role
    await db.put('staff',openid,{role,storeId:'a'})
    await page.onShow()
    assert.equal(page.data.canOpenOps,true,role)
  }
  await db.put('staff',openid,{role:'desk',storeId:'a',enabled:false})
  await page.onShow()
  assert.equal(page.data.canOpenOps,false)
  let finish
  request.mock.mockImplementation(action => action === 'session.open'
    ? new Promise(resolve => { finish = resolve })
    : dispatch(openid,{action}))
  const pending = page.onShow()
  assert.equal(page.data.canOpenOps,null)
  page.onHide()
  finish({actor:{role:'desk'}})
  await pending
  assert.equal(page.data.canOpenOps,null)
  request.mock.mockImplementation(action => action === 'session.open'
    ? Promise.reject(new Error('连接失败'))
    : dispatch(openid,{action}))
  await page.onShow()
  assert.equal(page.data.canOpenOps,false)
  assert.equal(page.data.store.id,'a')
  assert.equal(page.data.error,'')
})
