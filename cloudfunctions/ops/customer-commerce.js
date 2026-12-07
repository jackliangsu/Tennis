'use strict'

const booking = require('./booking')
const activities = require('./activities')
const {bookableActivities} = require('./customer-home')

const holdDuration = 5 * 60 * 1000
const calendarKinds = new Set(['booking','group','open','event','trial','lesson'])

function check(ok,message) {
  if (!ok) throw new Error(message)
}

function enabledStore(ctx) {
  check(ctx.store && ctx.store.enabled !== false,'门店已停用或不存在，请重新选择')
}

function member(ctx) {
  check(ctx.member,'请先在个人中心注册会员')
  return ctx.member
}

async function calendar(ctx,p) {
  enabledStore(ctx)
  const terms = await booking.memberTerms(ctx,ctx.member?.id,'booking')
  const date = p.date || ctx.today
  const lastDate = new Date(Date.parse(ctx.today+'T00:00:00Z') + terms.advanceDays*86400000).toISOString().slice(0,10)
  check(date >= ctx.today && date <= lastDate,'超出当前权益的提前预订天数')
  const grid = await booking.calendar(ctx,{date})
  const courts = grid.courts.map(court => ({
    id:court.id,name:court.name,number:court.number,
    slots:court.slots.map(({start,end,price,status,kind}) => {
      const slot = {start,end,price,status}
      if (status === 'occupied') return {...slot,kind:calendarKinds.has(kind) ? kind : 'other'}
      if (status !== 'free') return slot
      if (Date.parse(date+'T'+start+':00+08:00') <= ctx.now) return {...slot,status:'unavailable',reason:'past'}
      if (price == null) return {...slot,status:'unavailable',reason:'unpriced'}
      return slot
    })
  }))
  return {date,today:ctx.today,lastDate,storeName:ctx.store.name,registered:!!ctx.member,courts}
}

async function bookingOffer(ctx,p) {
  enabledStore(ctx)
  return booking.quote(ctx,{courtId:p.courtId,date:p.date,start:p.start,end:p.end,memberId:ctx.member?.id})
}

async function activityList(ctx,p) {
  enabledStore(ctx)
  const rows = await bookableActivities(ctx)
  return {storeName:ctx.store.name,rows:rows.filter(a => !p.type || p.type === a.kind)}
}

async function activityDetail(ctx,p) {
  enabledStore(ctx)
  const row = await ctx.db.get('activities',p.id)
  check(row && row.storeId === ctx.storeId,'该场次不存在或不在本店')
  const orders = await ctx.db.list('orders',{storeId:ctx.storeId,activityId:row.id})
  const activity = activities.summarize(row,orders,ctx)
  check(activity.accepting && activity.available > 0,'本场已截止、取消或满员')
  const {id,title,kind,date,start,end,courtId,courtName,coachName,cutoffAt,capacity,available} = activity
  const offer = await activities.enrollmentPrice(ctx,activity,ctx.member?.id)
  return {id,title,kind,date,start,end,courtId,courtName,coachName,cutoffAt,capacity,available,
    storeName:ctx.store.name,registered:!!ctx.member,...offer}
}

async function createHold(ctx,fields) {
  const buyer = member(ctx)
  const order = {
    ...fields,id:ctx.id(),storeId:ctx.storeId,storeName:ctx.store.name,memberId:buyer.id,
    customerName:buyer.name,actorId:ctx.openid,actorName:buyer.name,createdAt:ctx.now,
    expiresAt:ctx.now + holdDuration,source:'customer',status:'pending',method:'',
    received:0,refundStatus:'none'
  }
  await ctx.db.put('orders',order.id,order)
  return order
}

async function holdBooking(ctx,p) {
  member(ctx)
  const {courtId,date,start,end} = p
  const offer = await bookingOffer(ctx,{courtId,date,start,end})
  check(offer.due === p.expectedDue,'报价已变化，请重新核对')
  const order = await createHold(ctx,{business:'booking',title:offer.courtName+'订场',courtId,date,start,end,...offer})
  await booking.reserveSchedule(ctx,{...order,kind:'booking'})
  return {id:order.id}
}

async function holdActivity(ctx,p) {
  const buyer = member(ctx)
  enabledStore(ctx)
  // The same checks as a counter enrollment include duplicate member and last-seat validation.
  const offer = await activities.actions['activities.quote'](ctx,{id:p.id,memberId:buyer.id})
  check(offer.due === p.expectedDue,'报名费或会员权益已更新，请重新核价')
  const activity = await ctx.db.get('activities',p.id)
  const {courtId,courtName,title,date,start,end} = activity
  const order = await createHold(ctx,{business:activity.kind,activityId:activity.id,courtId,courtName,title,date,start,end,...offer})
  await ctx.db.put('activities',activity.id,{...activity,revision:(activity.revision || 0)+1})
  return {id:order.id}
}

async function ownOrder(ctx,id) {
  const buyer = member(ctx)
  const order = await ctx.db.get('orders',id)
  check(order && order.memberId === buyer.id && order.storeId === ctx.storeId,'未找到本人在本店的订单')
  return order
}

async function canConfirm(ctx,order) {
  if (order.status !== 'pending' || !(order.expiresAt > ctx.now)) return false
  if (order.business === 'booking') return !!await booking.heldCourt(ctx,order)
  const activity = await ctx.db.get('activities',order.activityId)
  if (activity?.storeId !== order.storeId || activity.status !== 'open') return false
  const now = ctx.observedAt || ctx.now
  if (now < order.expiresAt) return true
  // A delayed WeChat receipt can arrive after another participant took the released place.
  const others = (await ctx.db.list('orders',{storeId:order.storeId,activityId:activity.id})).filter(o =>
    o.id !== order.id && (o.status === 'confirmed' || (o.status === 'pending' && (o.expiresAt == null || o.expiresAt > now))))
  return others.length < activity.capacity && !others.some(o => o.memberId === order.memberId)
}

async function confirmPending(ctx,order,method) {
  check(['balance','wechat'].includes(method),'请选择支付方式')
  if (order.status === 'confirmed' && order.method === method) return order
  check(await canConfirm(ctx,order),'支付锁定已结束，请重新下单')
  check(method !== 'balance' || !order.wechatStarted,'本单已发起微信支付，请先核对微信支付结果')
  const confirmed = {...order,method,status:'confirmed',paidAt:ctx.now,received:order.due}
  if (order.business === 'booking') await booking.confirmHeldCourt(ctx,order)
  if (method === 'balance') await booking.changeBalance(ctx,confirmed,-order.due,'balance','订单余额消费')
  else await booking.ledger(ctx,confirmed,'wechat',order.due,'线上微信支付')
  await ctx.db.put('orders',order.id,confirmed)
  return confirmed
}

async function expirePending(ctx,order) {
  const current = await ctx.db.get('orders',order.id)
  if (!current || current.status !== 'pending' || !(current.expiresAt <= ctx.now)) return current
  return booking.cancelPaidOrder({...ctx,storeId:current.storeId},current,'超时未支付')
}

async function payBalance(ctx,p) {
  const order = await ownOrder(ctx,p.id)
  const result = await confirmPending(ctx,order,'balance')
  return {id:result.id,status:result.status}
}

function publicOrder(o,now,storeName) {
  const expired = o.status === 'pending' && o.expiresAt <= now
  const verifying = expired && o.wechatSync
  const fields = ['id','storeId','title','date','start','end','courtName','business','original','due','received',
    'discount','segments','createdAt','paidAt','expiresAt','cancelAt','cancelledAt','method','status','refundStatus','refundedAt','wechatStarted','wechatSync']
  const row = Object.fromEntries(fields.filter(key => o[key] !== undefined).map(key => [key,o[key]]))
  return {...row,storeName,status:verifying ? 'verifying' : expired ? 'cancelled' : o.status,
    cancelReason:expired && !verifying ? '超时未支付' : o.cancelReason || '',
    canCancel:!expired && (o.status === 'pending' || (o.status === 'confirmed' && now < o.cancelAt))}
}

async function orders(ctx,p) {
  if (!ctx.member) return {registered:false,rows:[],hasMore:false}
  const [rows,stores] = await Promise.all([ctx.db.list('orders',{memberId:ctx.member.id}),ctx.db.list('stores')])
  const names = new Map(stores.map(s => [s.id,s.name]))
  const page = Number.isSafeInteger(p.page) && p.page > 0 ? p.page : 0
  const matches = rows.filter(o => !p.id || o.id === p.id).sort((a,b) => b.createdAt-a.createdAt || a.id.localeCompare(b.id))
  return {registered:true,serverNow:ctx.now,balance:ctx.member.balance || 0,hasMore:matches.length > (page+1)*20,
    rows:matches.slice(page*20,page*20+20).map(o => publicOrder(o,ctx.now,names.get(o.storeId) || o.storeName || ''))}
}

async function cancel(ctx,p) {
  const order = await ownOrder(ctx,p.id)
  check(order.status !== 'confirmed' || ctx.now < order.cancelAt,'已到顾客取消截止时间')
  const result = await booking.cancelPaidOrder(ctx,order,'顾客申请取消')
  return {id:result.id,status:result.status}
}

const actions = {
  'customer.calendar':calendar,'customer.bookingQuote':bookingOffer,'customer.holdBooking':holdBooking,
  'customer.activities':activityList,'customer.activity':activityDetail,'customer.holdActivity':holdActivity,
  'customer.orders':orders,'customer.cancelOrder':cancel,'customer.payBalance':payBalance
}
const writes = ['customer.holdBooking','customer.holdActivity','customer.cancelOrder','customer.payBalance']
module.exports = {actions,writes,expirePending,confirmPending,canConfirm}
