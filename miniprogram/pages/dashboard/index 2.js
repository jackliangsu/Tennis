const api = require('../../utils/api')
const ui = require('../../utils/ui')
const {readOverview} = require('./overview')

const refreshIntervalMs = 60 * 1000

const slotKinds = [
  {id:'available', label:'可订'}, {id:'occupied', label:'已占用'},
  {id:'held', label:'待支付'}, {id:'blocked', label:'停用'}, {id:'unavailable', label:'已过时或未定价'}
]
const routes = {
  calendar:'/pages/calendar/index',
  bookings:'/pages/orders/index?business=booking&status=confirmed',
  group:'/pages/activities/index?section=activities&kind=group',
  open:'/pages/activities/index?section=activities&kind=open',
  event:'/pages/activities/index?section=activities&kind=event',
  trials:'/pages/activities/index?section=trial',
  report:'/pages/report/index'
}

function sameOverviewScope(a, b) {
  return a && a.actor && b && b.actor && a.storeId === b.storeId &&
    a.openid === b.openid && a.actor.role === b.actor.role && a.today === b.today
}

function formatOverview(result, role) {
  const {date, updatedAt, slots, courts, bookings, activityCounts, trials} = result
  const weekday = new Date(date + 'T12:00:00Z').getUTCDay()
  const [, month, day] = date.split('-')
  const finance = result.finance && ['merchant','manager'].includes(role) ? {
    received:ui.money(result.finance.received),
    balance:ui.money(result.finance.balance),
    refund:ui.money(result.finance.refund)
  } : null
  return {
    date, dayLabel:Number(month) + '月' + Number(day) + '日　星期' + '日一二三四五六'[weekday],
    updatedTime:ui.dateTime(updatedAt).slice(-5), finance,
    services:[
      {id:'bookings', name:'已确认订场', count:bookings, unit:'笔'},
      {id:'trials', name:ui.business.trial, count:trials, unit:'节'},
      ...['group','open','event'].map(id => ({id, name:ui.business[id], count:activityCounts[id], unit:'场'}))
    ],
    availableHours:slots.available / 2, occupiedHours:slots.occupied / 2,
    legend:slotKinds.filter(kind => slots[kind.id] > 0),
    courts:courts.map(court => ({
      id:court.id, name:court.name, availableHours:court.available / 2,
      segments:slotKinds.filter(kind => court[kind.id] > 0).map(kind => ({id:kind.id, count:court[kind.id]}))
    }))
  }
}

Page({
  data:{
    actor:null, connecting:true, loading:false, error:'', overview:null,
    openid:'', canBootstrap:false, bootstrapAddress:'', busy:false
  },
  onShow() {
    clearInterval(this.refreshTimer)
    this.refreshTimer = setInterval(() => {
      if (!this.data.loading && !this.data.busy && (this.data.actor || this.data.error)) this.refresh()
    }, refreshIntervalMs)
    return this.refresh()
  },
  onHide() {
    this.stopUpdates()
    this.setData({overview:null})
  },
  onUnload() { this.stopUpdates() },
  stopUpdates() {
    clearInterval(this.refreshTimer)
    this.refreshTimer = null
    this.sequence = (this.sequence || 0) + 1
  },
  async onPullDownRefresh() {
    try { await this.refresh() } finally { wx.stopPullDownRefresh() }
  },
  async refresh() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    this.setData({connecting:!this.data.actor, loading:true, error:''})
    let session
    try {
      session = await api.open()
      if (sequence !== this.sequence) return
      this.setData({
        actor:session.actor, canBootstrap:!!session.canBootstrap, openid:session.openid, connecting:false,
        ...(!sameOverviewScope(this.overviewSession, session) ? {overview:null} : {})
      })
      if (!session.actor) return
      if (!session.storeId) throw new Error('当前员工尚未关联可用门店，请联系商户管理员。')
      const result = await readOverview(session)
      if (sequence !== this.sequence) return
      if (result.storeId !== session.storeId || !sameOverviewScope(session, api.session())) {
        this.setData({overview:null})
        return
      }
      this.overviewSession = session
      this.setData({overview:formatOverview(result, session.actor.role)})
    } catch (err) {
      if (sequence !== this.sequence) return
      this.setData({overview:null, error:err.message || '读取失败，请重试'})
      if (!session) {
        this.setData({actor:null, canBootstrap:false, openid:''})
        try {
          const {openid} = await api.call('session.identity')
          if (sequence === this.sequence) this.setData({openid})
        } catch (_) {
          // The identity endpoint can be unavailable along with the session.
        }
      }
    } finally {
      if (sequence === this.sequence) this.setData({connecting:false, loading:false})
    }
  },
  openSection(event) {
    const {overview} = this.data
    const key = event.currentTarget.dataset.target
    const route = routes[key]
    if (!overview || !route || (key === 'report' && !overview.finance)) return
    const separator = route.includes('?') ? '&' : '?'
    wx.navigateTo({url:route + separator + 'date=' + overview.date})
  },
  input:ui.input,
  copyId() { if (this.data.openid) wx.setClipboardData({data:this.data.openid}) },
  bootstrap() {
    return ui.guard(this, async () => {
      const address = this.data.bootstrapAddress.trim()
      if (!address) throw new Error('请填写门店地址')
      if (address.length > 200) throw new Error('门店地址不能超过 200 个字符')
      await api.call('system.bootstrap', {address})
      await this.refresh()
    })
  }
})
