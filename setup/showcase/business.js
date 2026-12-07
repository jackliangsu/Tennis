'use strict'

// Generate the demonstration off-line by replaying the same operations as the staff app.
// Historical attendance snapshots retain the teaching coach as the actor.
const booking = require('../../cloudfunctions/ops/booking')
const activities = require('../../cloudfunctions/ops/activities')
const management = require('../../cloudfunctions/ops/management')
const {staged, matches, copy} = require('../../cloudfunctions/ops/storage')
const {auditFields} = require('../../cloudfunctions/ops/audit')

const dayMs = 86400000
const stores = [
  {id:'ace-riverside', team:'river', manager:'许澄', desk:'宋晴', group:'底线对拉 · 节奏与落点', open:'下班后一小时半 · 江畔畅打', match:'滨江俱乐部混双积分赛',
    rally:'江畔日落双打局', practice:'发球进阶 · 二发稳定性', guests:['穆晨','邵璐','季航','汪一凡','赵舒','苗桐','梁卓','罗欣然']},
  {id:'ace-park', team:'park', manager:'陆青', desk:'方遥', group:'网前截击 · 双打站位课', open:'林下球友会 · 双打轮转', match:'森庭俱乐部双打挑战赛',
    rally:'林间晚风双打局', practice:'正手专项 · 开放式击球', guests:['顾蕾','霍南','孟云帆','刘嘉','柳澄','范天琪','彭新','何薇']}
]
const actions = {...booking.actions, ...activities.actions, ...management.actions}
const dayOf = time => new Date(time + 8 * 3600000).toISOString().slice(0,10)
const memberId = n => 'ace-m' + String(n).padStart(2,'0')

async function buildBusiness({today, catalog, now = Date.now()}) {
  const midnight = Date.parse(today+'T00:00:00+08:00')
  if (!Number.isFinite(midnight) || dayOf(midnight) !== today || !Number.isFinite(now)) throw new Error('演示日期无效')
  const date = offset => dayOf(midnight + dayMs * offset)
  // Replaying against a different mock date is supported. An actual run never writes future transactions.
  const currentTime = dayOf(now) === today ? now : midnight + dayMs - 1
  const at = (offset,clock) => Math.min(Date.parse(date(offset)+'T'+clock+':00+08:00'),currentTime)
  const docs = catalog.map(({collection,id,value}) => ({collection,id,value:{...value,id}}))
  const db = staged({
    async get(collection,id) { return copy(docs.find(d=>d.collection===collection && d.id===id)?.value || null) },
    async list(collection,where={}) { return docs.filter(d=>d.collection===collection && matches(d.value,where)).map(d=>copy(d.value)) }
  })
  const events = []

  for (const [index, venue] of stores.entries()) {
    const storeId = venue.id
    const court = number => storeId+'-c'+number
    const coach = number => storeId+'-coach'+number
    // Use different regulars at each club. Members can also visit the sister club.
    const member = number => memberId(1+(number-1+index*4)%8)
    const guest = number => venue.guests[number%venue.guests.length]
    function add(key,action,payload,offset,time,role='desk') {
      const id = storeId+'-'+key
      const actor = {id:'staff-'+venue.team+'-'+role,storeId,name:venue[role],role}
      events.push({id,action,payload,storeId,actor,when:at(offset,time)})
      return id
    }
    function book(key,courtNo,day,start,end,customer,method,orderedDay,time) {
      const person = typeof customer === 'number' ? {memberId:member(customer)} : {guestName:customer}
      return add(key,'booking.create',{courtId:court(courtNo),date:date(day),start,end,method,...person},orderedDay,time)
    }
    function activity(key,kind,title,courtNo,coachNo,day,start,end,capacity,fee,minPeople=0,cutoffTime=start) {
      return add(key,'activities.create',{kind,title,courtId:court(courtNo),coachId:coachNo ? coach(coachNo) : '',
        date:date(day),start,end,cutoffTime,capacity,fee,minPeople},-3,'14:30','manager')
    }
    function enroll(id,key,customer,method,day,time) {
      const person = typeof customer === 'number' ? {memberId:member(customer)} : {guestName:customer}
      return add(key,'activities.enroll',{id,method,...person},day,time)
    }
    function trial(key,day,start,end,coachNo,courtNo,name,note,received,orderedDay,time) {
      return add(key,'activities.createTrial',{date:date(day),start,end,courtId:court(courtNo),coachId:coach(coachNo),
        guestName:name,note,received,method:'offline'},orderedDay,time)
    }

    // Yesterday and today already have a detailed schedule in the main showcase.
    const groupNames = ['正手斜线与回位','发球落点练习','双打截击与补位','底线节奏训练']
    const trialNotes = ['第一次拿拍，练习握拍与控球。','想试练双反，先评估击球距离。','亲子启蒙，体验短场对拉。']
    for (let offset = -29; offset <= -2; offset++) {
      const serviceDay = date(offset)
      const prefix = 'month-'+serviceDay+'-'
      const n = offset+29+index
      const weekday = new Date(serviceDay+'T12:00:00Z').getUTCDay()
      const weekend = weekday === 0 || weekday === 6
      const memberOrGuest = offset >= -10 && n%3 === 0 ? 1+n%8 : guest(n+1)
      const morning = weekend || n%2 === 0
      book(prefix+'first',1,offset,morning?'09:00':'11:00',morning?'10:00':'12:30',
        memberOrGuest,'offline',offset,'07:12')
      const late = book(prefix+'late',2,offset,n%3?'18:00':'17:30',n%3?'19:00':'18:30',
        guest(n+3),'offline',offset,'08:34')
      if (weekend) book(prefix+'weekend',3,offset,'10:30','12:00',guest(n+6),'offline',offset,'08:48')
      if (n%9 === 4) {
        add(prefix+'cancel','booking.cancel',{id:late,by:'customer',reason:'球友调整行程，提前取消晚场'},offset,'11:40')
        add(prefix+'refund','booking.refund',{id:late},offset,'12:10')
      }
      const coachNo = 3+n%6
      if ([2,4,5].includes(weekday)) {
        const trialId = trial(prefix+'trial',offset,'14:00','14:30',coachNo,3,guest(n+2),
          trialNotes[n%trialNotes.length],n%3===0?0:6800,offset,'09:24')
        add(prefix+'attendance','attendance',{id:trialId,status:n%11===0?'absent':'completed'},offset,'14:45')
      } else {
        const kind = weekday===0 && n%2===0 ? 'event' : weekday===6 ? 'open' : 'group'
        const title = kind==='group' ? groupNames[n%groupNames.length] : kind==='open' ? '周末球友双打局' : '周日短盘交流赛'
        const activityId = add(prefix+'session','activities.create',{kind,title,courtId:court(3),
          coachId:kind==='group'?coach(coachNo):'',date:serviceDay,start:'15:00',end:weekend?'17:00':'16:30',
          cutoffTime:'14:30',capacity:weekend?10:6,fee:kind==='group'?16000:8000},offset,'07:20','manager')
        for (let j=0; j<(weekend?3:2); j++) {
          enroll(activityId,prefix+'enroll-'+(j+1),guest(n+j),'offline',offset,'09:'+String(10+j*8))
        }
      }
    }

    // One receipt per credit; the same member account is debited by both stores.
    for (const [i,amount] of [180000,120000,90000,60000].entries()) {
      add('credit-'+(i+1),'management.adjustBalance',{memberId:member(i+1),delta:amount,received:amount,
        method:'offline',note:'到店储值 · 会员余额'},-5,'10:'+String(10+i*9),'manager')
    }
    const recharge = index ? 30000 : 50000
    add('return-credit','management.adjustBalance',{memberId:member(3),delta:recharge,received:recharge,
      method:'offline',note:'到店续充 · 日常训练'},0,index ? '10:05' : '09:50','manager')
    const family = activity('foundation','group',venue.group,1,1,0,'09:00','10:30',6,18000,3)
    const social = activity('afterwork','open',venue.open,2,0,0,'18:30','20:00',8,8000)
    const match = activity('ladder','event',venue.match,3,0,0,'19:00','21:00',12,9800)
    const rally = activity('rally','open',venue.rally,2,0,1,'18:30','20:00',8,8000,0,'18:00')
    const practice = activity('workshop','group',venue.practice,1,2,1,'13:30','15:00',6,20000)
    const futureMatch = activity('cup','event',index ? '森庭青年杯 · 周度积分站' : '滨江公开赛 · 俱乐部积分站',3,0,2,'14:00','17:00',16,12800)
    const past = activity('baseline','group',index ? '入门训练营 · 随挥与还原' : '控球练习 · 连续底线回合',2,1,-1,'10:00','11:30',6,16000,2)
    const cancelled = activity('rain','open','场地步法练习局',1,0,-1,'15:00','16:00',6,6000)
    add('rain-cancel','activities.cancel',{id:cancelled,reason:'场地积水，训练顺延至下一场畅打'},-2,'20:15','manager')

    for (const [i,customer] of [1,2,guest(0),guest(1)].entries()) {
      enroll(family,'morning-'+i,customer,i===0?'balance':'offline',-1,'16:'+String(10+i*3))
    }
    for (const [i,customer] of [3,guest(2),guest(4),4].entries()) {
      enroll(social,'social-'+i,customer,i===0?'balance':'offline',0,'08:'+String(15+i*4))
    }
    for (const [i,customer] of [1,2,guest(0),guest(3),guest(5),guest(7)].entries()) {
      enroll(match,'league-'+i,customer,i===0?'balance':'offline',-1,'14:'+String(10+i*3))
    }
    for (const [i,id] of [rally,practice,futureMatch,past].entries()) {
      enroll(id,'roster-'+i+'a',guest(i+1),'offline',-2,'16:'+String(10+i*2))
      enroll(id,'roster-'+i+'b',i+1,'balance',-2,'17:'+String(10+i*2))
    }
    if (!index) {
      enroll(match,'league-g',3,'offline',0,'09:45')
      enroll(social,'social-guest',guest(6),'offline',0,'10:12')
    }
    // Court calendar mixes busy windows with bookable windows, including a split-price booking.
    book('morning-reservation',1,0,'07:30','08:30',3,'balance',-1,'18:21')
    book('lunch-reservation',1,0,'11:00','12:30',guest(5),'offline',0,'07:47')
    book('evening-reservation',1,0,'17:30','18:30',1,'balance',0,'09:14')
    book('night-reservation',1,0,'20:00','21:00',guest(4),'offline',0,'10:29')
    book('practice-reservation',2,0,'09:00','10:30',guest(2),'offline',-1,'15:46')
    book('cross-store',2,0,'13:00','14:00',6,'balance',0,'09:32')
    book('afternoon-reservation',2,0,'15:00','16:30',guest(6),'offline',0,'10:06')
    book('dawn-reservation',3,0,'08:00','09:00',4,'balance',-1,'17:40')
    book('training-reservation',3,0,'14:00','15:30',guest(7),'offline',-1,'21:04')
    book('yesterday',1,-1,'17:30','18:30',guest(6),'offline',-1,'08:25')
    book('tomorrow',1,1,'10:00','11:30',2,'balance',0,'08:35')
    if (!index) {
      book('club-practice',3,0,'11:00','12:30',guest(1),'offline',0,'08:25')
      book('lunch-break',2,0,'11:30','12:30',guest(3),'offline',0,'09:18')
    }

    const pending = book('refund-pending',2,0,'20:00','21:00',guest(5),'offline',-1,'19:18')
    add('pending-cancel','booking.cancel',{id:pending,by:'customer',reason:'临时加班，申请取消晚场'},0,'08:55')
    const refunded = book('refund-complete',2,0,'11:00','12:00',guest(4),'offline',-2,'16:28')
    add('offline-cancel','booking.cancel',{id:refunded,by:'store',reason:'球友调整行程，已与门店确认'},-1,'19:00')
    add('refund-confirm','booking.refund',{id:refunded},0,'09:02')

    const completed = trial('trial-morning',0,'10:00','11:00',2,3,guest(4),'初次到店，安排握拍和基础控球评估。',9800,-1,'19:40')
    if (currentTime >= midnight+11*3600000) add('morning-result','attendance',{id:completed,status:'completed'},0,'11:04')
    trial('trial-evening',0,'16:30','17:00',1,3,guest(6),'双打爱好者，希望改善反手接发球。',0,0,'08:40')
    const priorTrial = trial('trial-history',-1,'13:00','13:30',2,3,guest(2),'参加发球动作测评。',0,-2,'16:40')
    add('past-result','attendance',{id:priorTrial,status:index ? 'absent' : 'completed'},-1,'13:38')
    trial('trial-upcoming',1,'11:30','12:00',2,3,guest(5),'首次握拍体验，门店提供球拍。',6800,0,'10:20')

    add('resurface','booking.block',{courtId:court(3),date:date(0),start:'15:00',end:'16:00',reason:'网柱与边线复检，前台协调受影响预约'},0,'08:32','manager')
    const oldBlock = add('net-check','booking.block',{courtId:court(2),date:date(-1),start:'08:00',end:'09:00',reason:'球网高度校正'},-2,'14:10','manager')
    add('net-ready','booking.unblock',{id:oldBlock},-1,'08:40','manager')
  }

  const order = events.sort((a,b)=>a.when-b.when)
  for (const event of order) {
    const {id,action,storeId,actor,when} = event
    const payload = {...event.payload}
    const isAdmin = actor.role === 'manager' || actor.role === 'merchant'
    let sequence = 0
    const ctx = {db,actor,isAdmin,storeId,store:await db.get('stores',storeId),now:when,today:dayOf(when),
      id:() => ++sequence === 1 ? id : id+'-'+sequence,
      requireAdmin() { if (!isAdmin) throw new Error('演示操作需要管理员权限：'+action) }}
    if (action === 'attendance') {
      const row = await db.get('trials',payload.id)
      await db.put('trials',row.id,{...row,status:payload.status,updatedAt:when,updatedBy:row.coachId})
      continue
    }
    if (action === 'booking.create' || action === 'activities.enroll') {
      const quoteAction = action === 'booking.create' ? 'booking.quote' : 'activities.quote'
      const quote = await actions[quoteAction](ctx,payload)
      payload.expectedDue = quote.due
      if (payload.method === 'offline') payload.received = quote.due
    }
    const result = await actions[action](ctx,payload)
    await db.put('audit',id+'-log',{...auditFields(action,result,storeId),actorId:actor.id,actorName:actor.name,
      refId:result?.id || payload.id || '',day:ctx.today,createdAt:when})
  }
  return [...db.changes.values()].filter(row=>row.value)
}

module.exports = {buildBusiness}
