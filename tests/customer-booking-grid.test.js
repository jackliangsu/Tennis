const test = require('node:test')
const assert = require('node:assert/strict')
const api = require('../miniprogram/utils/api')

let definition
global.Page = value => { definition = value }
try { require('../miniprogram/pages/customer-booking/index') } finally { delete global.Page }

const today = '2027-04-30'
const lastDate = '2027-05-02'
const storeId = 'store-a'

function schedule(date, registered) {
  const slot = (start,end,price,status = 'free',kind) => ({start,end,price,status,kind})
  return {date:date || today,today,lastDate,storeName:'林苑网球馆',registered,courts:[
    {id:'court-a',name:'一号场',number:'01',slots:[
      slot('09:00','09:30',4000),slot('09:30','10:00',6000),
      slot('10:00','10:30',6000,'held'),slot('10:30','11:00',6000)
    ]},
    {id:'court-b',name:'二号场',number:'02',slots:[
      slot('09:00','09:30',8000),slot('09:30','10:00',8000,'occupied','group'),
      slot('10:00','10:30',null,'unavailable'),slot('10:30','11:00',8000,'blocked'),
      slot('11:00','11:30',8000)
    ]}
  ]}
}

function offer(due) {
  return {original:due,due,discount:100,segments:[]}
}

function bookingPage(t, handlers = {}) {
  const requests = [], routes = [], prompt = t.mock.fn()
  const oldWx = global.wx
  global.wx = {getStorageSync() {},showToast() {},navigateTo:({url}) => routes.push(url)}
  t.after(() => { global.wx = oldWx })
  t.mock.method(Date,'now',() => Date.parse(today+'T08:00:00+08:00'))
  const page = {...definition,data:structuredClone(definition.data),
    setData(patch,done) { Object.assign(this.data,patch); done?.() },
    selectComponent(id) { assert.equal(id,'#registration-prompt'); return {openPrompt:prompt} }}
  t.mock.method(api,'call',async (action,payload,options) => {
    assert.equal(options.storeId,storeId)
    requests.push({action,payload})
    if (handlers[action]) return handlers[action](payload)
    if (action === 'customer.calendar') return schedule(payload.date,false)
    if (action === 'customer.bookingQuote') return offer(payload.courtId === 'court-a' ? 4000 : 8000)
    assert.fail('意外调用 '+action)
  })
  page.onLoad({storeId})
  return {page,requests,routes,prompt}
}

const cell = (row,col) => ({currentTarget:{dataset:{row,col}}})
const change = value => ({detail:{value}})
const dateCard = date => ({currentTarget:{dataset:{date}}})

test('同日各场地按时间对齐，不可订格与缺失时段都不能发起报价',async t => {
  const {page,requests} = bookingPage(t)
  await page.refresh()
  assert.deepEqual(page.data.rows.map(row => row.start),['09:00','09:30','10:00','10:30','11:00'])
  assert.deepEqual(page.data.courts.map(court => court.id),['court-a','court-b'])
  assert.equal(page.data.rows[1].cells[1].label,'团课')
  for (const [row,col] of [[1,1],[2,0],[2,1],[3,1],[4,0]]) await page.slot(cell(row,col))
  assert.equal(page.data.selection,null)
  assert.deepEqual(requests.map(r => r.action),['customer.calendar'])
  await page.slot(cell(0,0))
  assert.deepEqual(page.data.ends,['09:30','10:00'])
  await page.changeEnd(change(1))
  assert.deepEqual(requests.at(-1).payload,{date:today,courtId:'court-a',start:'09:00',end:'10:00'})
})

test('改选另一片场地后，先前场地的较晚报价不会改变选择和应付金额',async t => {
  let finishEarlier
  const {page} = bookingPage(t,{'customer.bookingQuote':p => p.courtId === 'court-a'
    ? new Promise(resolve => { finishEarlier = resolve }) : offer(8000)})
  await page.refresh()
  const earlier = page.slot(cell(0,0))
  await page.slot(cell(0,1))
  finishEarlier(offer(4000))
  await earlier
  assert.equal(page.data.court.id,'court-b')
  assert.equal(page.data.selection.courtId,'court-b')
  assert.deepEqual(page.data.ends,['09:30'])
  assert.equal(page.data.quote.due,8000)
})

test('日期卡片按可订顺序显示月日和星期，点选跨月日期后清除所选时段和报价',async t => {
  const {page,requests} = bookingPage(t)
  await page.refresh()
  assert.deepEqual(page.data.dateOptions.map(({date,weekday,monthDay}) => [date,weekday,monthDay]),[
    [today,'今天','4-30'],['2027-05-01','周六','5-1'],[lastDate,'周日','5-2']
  ])
  assert.equal(page.data.date,today)
  await page.selectDate(dateCard(today))
  await page.selectDate(dateCard('2027-04-29'))
  assert.equal(requests.length,1)
  await page.slot(cell(0,0))
  await page.selectDate(dateCard('2027-05-01'))
  assert.equal(page.data.date,'2027-05-01')
  assert.equal(page.data.selection,null)
  assert.equal(page.data.quote,null)
  await page.selectDate(dateCard(lastDate))
  for (const invalid of ['2027-05-03','2027-04-31','','invalid']) await page.selectDate(dateCard(invalid))
  assert.equal(page.data.date,lastDate)
  assert.deepEqual(requests.filter(r => r.action === 'customer.calendar').map(r => r.payload.date || today),
    [today,'2027-05-01',lastDate])
})

test('权益仅开放今天时只展示当天，权益扩大后可选新日期，收窄后自动回到今天',async t => {
  let end = today
  const {page,requests} = bookingPage(t,{
    'customer.calendar':({date}) => {
      if (date && date > end) {
        throw Object.assign(new Error('超出当前权益的提前预订天数'),{definitive:true})
      }
      return {...schedule(date,end !== today),lastDate:end}
    }
  })
  await page.refresh()
  assert.deepEqual(page.data.dateOptions.map(option => option.date),[today])
  await page.selectDate(dateCard('2027-05-01'))
  assert.equal(requests.length,1)
  end = lastDate
  await page.refresh()
  await page.selectDate(dateCard(lastDate))
  await page.slot(cell(0,0))
  assert.equal(page.data.date,lastDate)
  assert.equal(page.data.quote.due,4000)
  end = today
  await page.refresh()
  assert.equal(requests.at(-2).payload.date,lastDate)
  assert.ok(!requests.at(-1).payload.date)
  assert.equal(page.data.error,'')
  assert.deepEqual(page.data.dateOptions.map(option => option.date),[today])
  assert.equal(page.data.date,today)
  assert.equal(page.data.selection,null)
  assert.equal(page.data.quote,null)
})

test('访客在报价详情提交时原页注册，刷新保留有效选择并按最新报价下单',async t => {
  let registered = false
  const {page,routes,requests,prompt} = bookingPage(t,{
    'customer.calendar':p => schedule(p.date,registered),
    'customer.bookingQuote':() => offer(registered ? 9000 : 10000),
    'customer.holdBooking':() => ({id:'order-1'})
  })
  await page.refresh()
  await page.slot(cell(0,0))
  await page.changeEnd(change(1))
  page.showDetails()
  assert.equal(page.data.detailsOpen,true)
  await page.submit()
  assert.equal(prompt.mock.callCount(),1)
  assert.deepEqual(routes,[])
  assert.ok(!requests.some(r => r.action === 'customer.holdBooking'))
  registered = true
  await page.refresh()
  assert.equal(page.data.selection.end,'10:00')
  assert.equal(page.data.quote.due,9000)
  page.showDetails()
  await page.submit()
  assert.deepEqual(requests.at(-1),{action:'customer.holdBooking',payload:{
    date:today,courtId:'court-a',start:'09:00',end:'10:00',expectedDue:9000}})
  assert.deepEqual(routes,['/pages/customer-orders/index?id=order-1&storeId=store-a'])
})
