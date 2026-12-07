'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const {stores} = require('./build')
const {chinaDay} = require('../../cloudfunctions/ops/service')
const {image,contentBlocks} = require('../../cloudfunctions/ops/content')
const booking = require('../../cloudfunctions/ops/booking')
const home = require('../../cloudfunctions/ops/home-settings').actions
const management = require('../../cloudfunctions/ops/management').actions
const activities = require('../../cloudfunctions/ops/activities').actions
const dashboard = require('../../cloudfunctions/ops/dashboard').actions

function reader(rows) {
  const tables = new Map()
  for (const {collection,id,value} of rows) {
    if (!tables.has(collection)) tables.set(collection,new Map())
    const table = tables.get(collection)
    assert.ok(!table.has(id),'重复记录 '+collection+'/'+id)
    table.set(id,{...value,id})
  }
  return {
    get(collection,id) { return tables.get(collection)?.get(id) || null },
    list(collection,where={}) {
      return Array.from(tables.get(collection)?.values() || []).filter(row =>
        Object.entries(where).every(([k,v])=>row[k] === v))
    }
  }
}

function richContent(ctx,blocks) {
  const values = contentBlocks(ctx,blocks)
  for (const kind of ['text','image']) assert.ok(values.some(b=>b.type===kind),'缺少图文段落 '+kind)
}

async function verifyContent(ctx, coachesPerStore) {
  const read = section => home['home.read'](ctx,{section})
  const banners = await read('banners')
  if (ctx.storeId === 'ace-park') {
    assert.equal(banners.value.length,3)
    assert.ok(banners.value.every(b => b.description === b.targetName),'轮播图片描述应与对应文章标题一致')
    assert.ok(banners.value.every(b => b.target === 'article'))
    assert.equal(new Set(banners.value.map(b => b.image)).size,3)
    assert.equal(new Set(banners.value.map(b => b.targetId)).size,3)
  } else {
    assert.deepEqual(new Set(banners.value.map(b => b.target)),new Set(['none','article','activity']))
  }
  for (const banner of banners.value) {
    image(ctx,banner.image,true)
    if (banner.target === 'none') assert.equal(banner.targetId,'')
    if (banner.target === 'article') assert.ok(banners.articles.some(a=>a.id===banner.targetId && a.name===banner.targetName))
    if (banner.target === 'activity') assert.ok(banners.activities.some(a=>a.id===banner.targetId && a.name===banner.targetName && a.bookable))
  }
  const articles = await read('articles')
  assert.ok(articles.value.length >= 3)
  for (const record of articles.value) {
    const {value} = await home['home.article'](ctx,{id:record.id})
    assert.equal(value.title,record.name)
    image(ctx,value.cover,true)
    richContent(ctx,value.blocks)
    if (value.activityId) assert.ok(articles.activities.some(a=>a.id===value.activityId && a.name===value.activityLabel))
  }
  const guide = await read('guide')
  assert.deepEqual(Object.keys(guide.value).sort(), ['facilities','hours','phone'])
  assert.ok(guide.value.hours && guide.value.phone && guide.value.facilities)
  const contact = await read('contact')
  image(ctx,contact.value.qr,true)
  assert.ok(contact.value.wechat)

  const config = await management['management.config'](ctx,{})
  const options = await activities['activities.options'](ctx,{})
  if (coachesPerStore) assert.equal(config.coaches.length,coachesPerStore,'教练人数与演示计划不符')
  const portraits = new Set()
  for (const coach of config.coaches) {
    const profile = await management['management.coachProfile'](ctx,{id:coach.id})
    assert.ok(profile.name && profile.phone)
    portraits.add(image(ctx,profile.photo,true))
    richContent(ctx,profile.blocks)
    assert.equal(options.coaches.some(c=>c.id === coach.id),coach.enabled !== false)
  }
  assert.equal(portraits.size,config.coaches.length,'每位教练应有独立照片')
}

function checkBalance(db,member) {
  const changes = db.list('ledger',{memberId:member.id}).filter(e=>e.delta !== undefined)
    .sort((a,b)=>a.createdAt-b.createdAt)
  let balance = 0
  for (const e of changes) {
    assert.equal(e.balanceBefore,balance,'余额流水不连续 '+e.id)
    balance += e.delta
    assert.ok(balance >= 0)
    assert.equal(e.balanceAfter,balance,'余额变动错误 '+e.id)
  }
  assert.equal(balance,member.balance,member.id)
}

async function verify(plan) {
  const {rows,date,now} = plan
  assert.equal(chinaDay(now),date)
  const db = reader(rows)
  const stats = {}
  for (const row of rows) {
    stats[row.collection] = (stats[row.collection] || 0)+1
    if (row.value.createdAt !== undefined) assert.ok(row.value.createdAt<=now,'未来创建时间 '+row.id)
  }
  db.list('members').forEach(m=>checkBalance(db,m))
  const reports = []
  const scope = storeId => ({db,storeId,store:db.get('stores',storeId),today:date,now,
    actor:{role:'merchant'},isAdmin:true,requireAdmin(){},requireMerchant(){}})
  for (const storeId of stores) {
    const ctx = scope(storeId)
    await verifyContent(ctx,plan.coachesPerStore)
    const overview = await dashboard['dashboard.overview'](ctx,{})
    assert.ok(overview.slots.occupied > 0 && overview.slots.blocked > 0)
    const orders = db.list('orders',{storeId})
    const trials = db.list('trials',{storeId})
    const allEntries = db.list('ledger',{storeId})
    const serviceDays = new Set(orders.filter(o=>o.business==='booking' && o.status==='confirmed').map(o=>o.date))
    const receiptDays = new Set(allEntries.filter(e=>e.kind==='offline' && e.amount>0).map(e=>e.day))
    const teaching = [...db.list('activities',{storeId}), ...trials]
    const coachedDays = new Set(teaching.filter(row=>row.status!=='cancelled').map(row=>row.date))
    for (let i=0; i<(plan.historyDays || 0); i++) {
      const day = chinaDay(now-i*86400000)
      assert.ok(serviceDays.has(day) && receiptDays.has(day) && coachedDays.has(day), storeId+' 缺少当日业务 '+day)
    }
    for (const order of orders) {
      const payment = allEntries.filter(e=>e.refId===order.id && e.kind===order.method)
      assert.equal(payment.length,1,order.id)
      assert.equal(payment[0].amount,order.due)
      assert.equal(order.received,order.due)
      const refunds = allEntries.filter(e=>e.refId === order.id && e.kind === 'refund')
      assert.equal(refunds.length,order.refundStatus === 'refunded' ? 1 : 0,order.id)
      if (refunds.length) assert.equal(refunds[0].amount,order.received)
      if (order.activityId) assert.equal(db.get('activities',order.activityId)?.storeId,storeId)
    }
    assert.ok(orders.some(o=>o.refundStatus==='pending') && orders.some(o=>o.refundStatus==='refunded'))
    assert.ok(trials.some(t=>t.received===0) && trials.some(t=>t.received>0))
    // Check every accounting day, including prior-day purchases for today's services.
    for (const day of new Set(allEntries.map(e=>e.day))) {
      const report = await booking.report(ctx,{date:day})
      const expected = {wechat:0,offline:0,balance:0,refund:0,adjust:0}
      for (const e of report.entries) {
        assert.equal(e.day,chinaDay(e.createdAt))
        assert.ok(Object.hasOwn(expected,e.kind))
        expected[e.kind] += e.amount
        const original = await booking.actions['booking.trace'](ctx,{refId:e.refId,business:e.business})
        assert.equal(original.record.storeId,storeId)
        assert.ok(original.record.id===e.refId || original.record.refId===e.refId)
      }
      assert.deepEqual(report.totals,expected)
      assert.equal(report.entries.length,allEntries.filter(e=>e.day===day).length)
    }
    const appointments = [...orders.filter(o=>o.business==='booking'), ...db.list('activities',{storeId}), ...trials]
    for (const serviceDay of new Set(appointments.map(r=>r.date))) {
      const {courts} = await booking.calendar(ctx,{date:serviceDay})
      for (const row of appointments.filter(r=>r.date===serviceDay)) {
        const court = courts.find(c=>c.id===row.courtId)
        assert.ok(court,row.id)
        const slots = court.slots.filter(s=>s.start>=row.start && s.start<row.end)
        assert.ok(slots.length,row.id)
        assert.ok(slots.every(s=>(s.refId===row.id)===(row.status!=='cancelled')),row.id)
      }
    }
    reports.push({storeId,name:ctx.store.name,bookings:overview.bookings,activities:overview.activities,trials:overview.trials,
      occupiedSlots:overview.slots.occupied,totals:(await booking.report(ctx,{date})).totals})
  }
  const allStores = await booking.report(scope(stores[0]),{date,allStores:true})
  for (const key of Object.keys(allStores.totals)) {
    assert.equal(allStores.totals[key],reports.reduce((sum,r)=>sum+r.totals[key],0))
  }
  return {date,stats,reports}
}

if (require.main === module) {
  Promise.resolve().then(() => {
    if (!process.argv[2]) throw new Error('用法：node setup/showcase/verify.js <计划文件.json>')
    return verify(JSON.parse(fs.readFileSync(process.argv[2],'utf8')))
  }).then(summary=>console.log(JSON.stringify(summary,null,2))).catch(err=>{console.error(err.message);process.exitCode=1})
}
module.exports = {verify}
