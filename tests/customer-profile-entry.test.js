const test = require('node:test')
const assert = require('node:assert/strict')
const api = require('../miniprogram/utils/api')

test('进入我的按查询结果提示注册，取消后留在当前页，成功后直接显示会员',async t => {
  let config
  global.Page = value => { config = value }
  try { require('../miniprogram/pages/customer-profile/index') } finally { delete global.Page }
  const prompt = {data:{visible:false,busy:false}, opens:0, openPrompt() { this.opens++; this.data.visible = true }}
  const page = {...config,data:{...config.data},selectComponent:() => prompt,
    setData(value,done) { Object.assign(this.data,value); done?.() }}
  let response
  t.mock.method(api,'call',async action => {
    assert.equal(action,'customer.profile')
    return response
  })

  response = {member:null}
  await page.onShow()
  assert.equal(prompt.opens,1)
  prompt.data.visible = false
  assert.equal(page.data.loading,false)

  let finish
  response = new Promise(resolve => { finish = resolve })
  const oldCheck = page.onShow()
  page.onHide()
  finish({member:null})
  await oldCheck
  assert.equal(prompt.opens,1)

  response = {member:null}
  await page.onShow()
  assert.equal(prompt.opens,2)
  prompt.data.visible = false
  response = {member:{name:'小林',number:'M001',balance:0}}
  await page.refresh()
  await page.onShow()
  assert.equal(prompt.opens,2)
  assert.equal(page.data.member.number,'M001')

  response = Promise.reject(new Error('读取失败'))
  await page.onShow()
  assert.equal(page.data.error,'读取失败')
  assert.equal(prompt.opens,2)
})

test('点击首页会员入口先查身份，访客在原页取消，会员才进入目标页',async t => {
  let home, component
  const original = {Page:global.Page,Component:global.Component,wx:global.wx}
  t.after(() => {
    for (const [key,value] of Object.entries(original)) {
      if (value === undefined) delete global[key]; else global[key] = value
    }
  })
  global.Page = p => { home = p }
  global.Component = c => { component = c }
  require('../miniprogram/pages/customer-home/index')
  require('../miniprogram/components/member-registration/index')
  const routes = [], notices = []
  global.wx = {navigateTo:({url}) => routes.push(url),showToast() {},showModal:({content}) => notices.push(content)}
  const prompt = {...component.methods,data:{...component.data},setData(p) { Object.assign(this.data,p) },triggerEvent() {}}
  const page = {...home,selectComponent:() => prompt}
  let status = {registered:false}, checks = 0
  t.mock.method(api,'call',async action => {
    if (action === 'customer.register') { status = {registered:true}; return {number:'M001'} }
    assert.equal(action,'customer.registrationStatus')
    checks++
    return status
  })
  await page.profile()
  assert.equal(prompt.data.visible,true)
  prompt.dismiss()
  assert.equal(prompt.data.visible,false)
  assert.deepEqual(routes,[])
  await page.profile()
  assert.equal(prompt.data.visible,true)
  await prompt.authorize({detail:{errMsg:'getPhoneNumber:fail user deny'}})
  assert.equal(prompt.data.visible,false)
  assert.deepEqual(routes,[])
  await page.profile()
  await prompt.authorize({detail:{errMsg:'getPhoneNumber:ok',code:'test-code'}})
  assert.deepEqual(routes,[])
  await page.profile()
  assert.deepEqual(routes,['/pages/customer-profile/index'])

  let finish
  status = new Promise(resolve => { finish = resolve })
  const prior = page.profile()
  await page.profile()
  assert.equal(checks,5)
  component.pageLifetimes.hide.call(prompt)
  finish({registered:true})
  await prior
  assert.equal(routes.length,1)
  status = Promise.reject(new Error('连接失败'))
  await page.profile()
  assert.deepEqual(notices,['连接失败'])
  assert.equal(prompt.data.visible,false)
  assert.equal(routes.length,1)
})
