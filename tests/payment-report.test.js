const test = require('node:test')
const assert = require('node:assert/strict')
const api = require('../miniprogram/utils/api')
const ui = require('../miniprogram/utils/ui')

const pages = {}
for (const name of ['report','orders']) {
  global.Page = definition => { pages[name] = definition }
  try { require('../miniprogram/pages/'+name+'/index') } finally { delete global.Page }
}
function page(name) {
  const definition = pages[name]
  return {...definition,data:{...definition.data},setData(values){ Object.assign(this.data,values) }}
}
function ledger(id,kind,amount,method) {
  return {id,refId:id,kind,amount,method,storeId:'east',business:'booking'}
}

test('经营日报默认汇总，切店后查看该店，失去商户权限后清空报表', async t => {
  const session = {actor:{role:'merchant'}, storeId:'east', stores:[{id:'east',name:'东馆'},{id:'west',name:'西馆'}]}
  t.mock.method(api,'open',async () => session)
  t.mock.method(api,'session',() => session)
  const calls = t.mock.method(api,'call',async () => ({entries:[],totals:{}}))
  global.wx = {setNavigationBarTitle() {}}
  t.after(() => { delete global.wx })
  const report = page('report')
  report.onLoad({section:'merchant'})
  await report.onShow()
  assert.equal(report.data.stores[0].name,'全部门店')
  assert.equal(calls.mock.calls[0].arguments[1].allStores,true)
  await report.filter({currentTarget:{dataset:{key:'storeIndex'}}, detail:{value:2}})
  assert.equal(calls.mock.calls[1].arguments[1].allStores,false)
  assert.equal(calls.mock.calls[1].arguments[1].merchantScope,true)
  assert.equal(calls.mock.calls[1].arguments[2].storeId,'west')
  for (const role of ['manager','desk']) {
    session.actor.role = role
    await report.onShow()
    assert.equal(report.data.unauthorized,true)
    assert.deepEqual(report.data.stores,[])
    assert.equal(calls.mock.callCount(),2)
  }
})

test('older report service groups all historical offline receipts and refunds with one scoped request',async t => {
  const store = {id:'east',name:'东馆'}
  const entries = [
    ledger('cash','offline',1000,'cash'), ledger('scan','offline',2000,'offlineWechat'),
    ledger('card','refund',100,'card'), ledger('other','refund',200,'other'),
    ledger('no-method','offline',300), ledger('new','offline',500,'offline'),
    ledger('online','wechat',700,'wechat'), ledger('unknown-refund','refund',900),
    ledger('balance-refund','refund',1400,'balance'), ledger('online-with-legacy-method','wechat',100,'offlineWechat')
  ]
  const report = page('report')
  t.mock.method(api,'session',()=>({actor:{role:'manager'},stores:[store],storeId:'east'}))
  report.data.date = '2026-11-24'
  report.data.businessIndex = report.data.businesses.findIndex(b => b.id === 'booking')
  report.data.methodIndex = report.data.methods.findIndex(m => m.id === 'offline')
  const call = t.mock.method(api,'call',async () => ({entries,totals:{offline:3800,refund:2600,wechat:800}}))
  await report.onShow()

  assert.deepEqual(report.data.methods.map(m => m.id).sort(),['','balance','offline'])
  assert.equal(call.mock.callCount(),1)
  assert.deepEqual(call.mock.calls[0].arguments,['booking.report',{
    date:'2026-11-24',allStores:false,method:'',business:'booking'
  },{storeId:'east'}])
  assert.deepEqual(report.data.entries.map(e => e.id),['cash','scan','card','other','no-method','new'])
  assert.ok(report.data.entries.every(e => e.methodName === '线下收款'))
  assert.deepEqual(Object.fromEntries(report.data.totals.map(t => [t.id,t.amount])),
    {wechat:'0.00',offline:'38.00',balance:'0.00',refund:'3.00',adjust:'0.00'})
})

test('current report service receives the unified method and preserves source lookup and historical online labels',async t => {
  const store = {id:'east',name:'东馆'}
  const report = page('report')
  t.mock.method(api,'session',()=>({actor:{role:'manager'},stores:[store],storeId:'east',unifiedOfflinePayments:true}))
  const call = t.mock.method(api,'call', async (action,params) => {
    if (action === 'booking.trace') return {type:'order',record:{id:params.refId,date:'2026-11-24',start:'10:00',end:'11:00',method:'offlineWechat'}}
    const entries = [ledger('old-scan','offline',9000,'offlineWechat')]
    if (!params.method) entries.push(ledger('online','wechat',700,'wechat'))
    return {entries,totals:{offline:9000,wechat:params.method ? 0 : 700}}
  })
  await report.onShow()
  assert.equal(report.data.entries[0].methodName,'线下收款')
  assert.ok(report.data.entries[1].methodName && report.data.entries[1].methodName !== '线下收款')
  report.data.methodIndex = report.data.methods.findIndex(m => m.id === 'offline')
  await report.refresh()
  assert.equal(call.mock.calls[1].arguments[1].method,'offline')
  await report.trace({currentTarget:{dataset:{id:'old-scan'}}})
  assert.deepEqual(call.mock.calls[2].arguments,['booking.trace',{refId:'old-scan',storeId:'east',business:'booking'},{storeId:'east'}])
  assert.ok(report.data.fields.some(f => f.name === '收款方式' && f.value === '线下收款'))
})

test('historical orders display current labels and only pending offline orders offer manual refunds',async t => {
  const orders = page('orders')
  const methods = ['cash','offlineWechat','card','other','offline','balance','wechat']
  t.mock.method(api,'call',async () => methods.map(method => ({id:method,method,refundStatus:'pending'})))
  await orders.search()
  assert.deepEqual(orders.data.rows.filter(r => r.canRefundOffline).map(r => r.id),methods.slice(0,5))
  assert.ok(orders.data.rows.slice(0,5).every(r => r.methodName === '线下收款'))
  assert.equal(orders.data.rows[5].methodName,'会员余额')
  const confirm = t.mock.method(ui,'confirm',async () => false)
  await orders.refund({currentTarget:{dataset:{id:'wechat'}}})
  assert.equal(confirm.mock.callCount(),0)
  await orders.refund({currentTarget:{dataset:{id:'offlineWechat'}}})
  assert.equal(confirm.mock.callCount(),1)
})
