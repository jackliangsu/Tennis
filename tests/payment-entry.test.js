const test = require('node:test')
const assert = require('node:assert/strict')
const api = require('../miniprogram/utils/api')
const ui = require('../miniprogram/utils/ui')

const pages = {}
global.Page = definition => { pages[currentPage] = definition }
let currentPage
try {
  for (currentPage of ['checkout','activities','management']) require('../miniprogram/pages/' + currentPage + '/index')
} finally { delete global.Page }

function page(name) {
  return {...pages[name], data:structuredClone(pages[name].data), setData(change) {
    for (const [path, value] of Object.entries(change)) {
      const keys = path.split('.')
      const last = keys.pop()
      const parent = keys.reduce((parent, key) => parent[key], this.data)
      parent[last] = value
    }
  }}
}
const tap = dataset => ({currentTarget:{dataset}})
function cashier(t) {
  global.wx = {showToast() {}, pageScrollTo() {}, redirectTo() {}, showModal(options) { assert.fail(options.content) }}
  t.after(() => { delete global.wx })
  return t.mock.method(api, 'call', async () => ({id:'order'}))
}

test('counter booking only offers balance for a member, and returns to offline receipts for a guest', async t => {
  const writes = cashier(t)
  t.mock.method(ui,'confirm',async () => true)
  const checkout = page('checkout')
  checkout.requote = () => {}
  checkout.setData({quote:{due:9000}, received:'75.00', guestName:'访客', member:{id:'member',name:'会员'}})
  checkout.mode(tap({mode:'member'}))
  assert.deepEqual(checkout.data.methods.map(x => x.name), ['线下收款','会员余额'])
  checkout.input({currentTarget:{dataset:{key:'methodIndex'}}, detail:{value:1}})
  await checkout.submit()
  const [, balance] = writes.mock.calls[0].arguments
  assert.deepEqual([balance.method,balance.memberId,balance.received], ['balance','member',9000])
  checkout.mode(tap({mode:'guest'}))
  assert.deepEqual(checkout.data.methods.map(x => x.name), ['线下收款'])
  await checkout.submit()
  const [, offline] = writes.mock.calls[1].arguments
  assert.deepEqual([offline.method,offline.memberId,offline.received], ['offline','',9000])
})

test('activity enrolment and trial editor submit the payment method available to that guest', async t => {
  const writes = cashier(t)
  const activity = page('activities')
  activity.refresh = () => {}
  activity.setData({date:'2026-11-30', activity:{id:'group'}})
  activity.openEditor(tap({type:'enroll'}))
  activity.pickPerson(tap({id:'member'}))
  activity.setData({'form.memberId':'member', quote:{due:5000}})
  activity.choose({currentTarget:{dataset:{key:'method'}}, detail:{value:1}})
  await activity.save(tap({op:'enroll'}))
  const [action, memberOrder] = writes.mock.calls[0].arguments
  assert.deepEqual([action,memberOrder.method,memberOrder.memberId,memberOrder.received], ['activities.enroll','balance','member',5000])
  activity.openEditor(tap({type:'enroll'}))
  activity.setData({'form.guestName':'访客','form.received':'32.10', quote:{due:5000}})
  assert.deepEqual(activity.data.methods.map(x => x.id), ['offline'])
  await activity.save(tap({op:'enroll'}))
  const [, enrollment] = writes.mock.calls[1].arguments
  assert.deepEqual([enrollment.method,enrollment.memberId,enrollment.received], ['offline','',5000])
  const slot = {storeId:'east', date:'2026-11-30', courtId:'court', courtName:'一号场', start:'13:00', end:'14:00'}
  t.mock.method(api,'session',() => ({storeId:slot.storeId,actor:{role:'desk'}}))
  activity.store = slot.storeId
  activity.setData({section:'trial',storeEnabled:true,activity:null})
  let picker
  global.wx.navigateTo = options => {picker = options}
  for (const amount of ['0', '28.50']) {
    activity.openEditor(tap({type:'createTrial'}))
    assert.match(picker.url,/mode=trial/)
    assert.equal(activity.data.editor,'')
    picker.events.activitySlot(slot)
    assert.equal(activity.data.form.received,'0')
    activity.setData({'form.guestName':'体验访客','form.received':amount})
    assert.deepEqual(activity.data.methods.map(x => x.id), ['offline'])
    await activity.save(tap({op:'createTrial'}))
    const [action, trial] = writes.mock.calls.at(-1).arguments
    assert.deepEqual([trial.courtId,trial.date,trial.start,trial.end],[slot.courtId,slot.date,slot.start,slot.end])
    assert.deepEqual([action,trial.method,trial.received], ['activities.createTrial','offline',ui.cents(amount)])
  }
})

test('member balance top-up, membership and course receipts use the fixed offline method', async t => {
  const writes = cashier(t)
  const management = page('management')
  management.refresh = () => {}
  management.setData({detail:{member:{id:'member', name:'会员', number:'M1'}},
    cfg:{levels:[{id:'level',name:'银卡'}], courses:[{id:'course',name:'网球课'}]}})
  const forms = [
    ['adjustBalance',{amount:'50',note:'办理充值',received:'35'}],
    ['setMembership',{expiresOn:'2027-11-30',received:'0'}],
    ['grant',{received:'100'}]
  ]
  for (const [type, input] of forms) {
    management.openForm(tap({type}))
    const fields = management.data.form.fields
    assert.ok(!fields.some(field => field.key === 'method'))
    for (const [key,value] of Object.entries(input)) fields.find(field => field.key === key).value = value
    await management.submitForm()
    const [action, payload] = writes.mock.calls.at(-1).arguments
    assert.deepEqual([action,payload.method,payload.received], ['management.' + type,'offline',ui.cents(input.received)])
  }
})

test('rosters and trials permit only pending offline refunds, including previous counter payment types', async t => {
  const apiCall = cashier(t)
  t.mock.method(api, 'session', () => ({actor:{role:'desk'}, storeId:'store'}))
  const rows = [
    {id:'card', method:'card', refundStatus:'pending'},
    {id:'offline', method:'offline', refundStatus:'pending'},
    {id:'online', method:'wechat', refundStatus:'pending'},
    {id:'balance', method:'balance', refundStatus:'pending'},
    {id:'done', method:'offline', refundStatus:'refunded'}
  ]
  const responses = {
    'activities.options':{courts:[],coaches:[]}, 'activities.trialList':{rows,arranged:0,attended:0},
    'activities.roster':{orders:rows,activity:{id:'session',kind:'group',fee:0}}
  }
  apiCall.mock.mockImplementation(async action => {
    assert.ok(action in responses, action)
    return responses[action]
  })
  const activity = page('activities')
  activity.setData({section:'trial', date:'2026-11-30'})
  await activity.refresh()
  await activity.loadRoster('session',activity.sequence)
  for (const [op, records] of [['refundOrder',activity.data.orders], ['refundTrial',activity.data.trials]]) {
    assert.deepEqual(records.filter(row => row.canRefundOffline).map(row => row.id), ['card','offline'])
    assert.deepEqual(records.map(row => row.refundText), ['待线下实际退款','待线下实际退款','待退款','待退款','已退款'])
    const callsBefore = apiCall.mock.callCount()
    for (const id of ['online','balance','done']) await activity.save(tap({op,id}))
    assert.equal(apiCall.mock.callCount(), callsBefore)
  }
})
