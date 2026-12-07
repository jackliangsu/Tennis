const api = require('../../utils/api')
const ui = require('../../utils/ui')

Page({
  data: {
    date:'', courts:[], closures:[], admin:false, loading:true, error:'', busy:false,
    formOpen:false, reason:'', courtIndex:0, starts:[], ends:[], startIndex:0, endIndex:0
  },
  onLoad(options = {}) { this.setData({date:ui.viewDate(options.date)}) },
  onShow() { return this.load() },
  async load() {
    const token = this.token = (this.token || 0) + 1
    const date = this.data.date
    this.setData({loading:true, error:'', formOpen:false, admin:false, courts:[], closures:[]})
    try {
      const session = await api.open()
      if (token !== this.token || !ui.protectedPage()) return
      const options = {storeId:session.storeId}
      const [{courts}, closures] = await Promise.all([
        api.call('booking.config', {}, options),
        api.call('booking.closures', {date}, options)
      ])
      if (token !== this.token || api.session().storeId !== session.storeId) return
      this.storeId = session.storeId
      const names = new Map(courts.map(c => [c.id,c.name]))
      this.setData({courts, admin:['merchant','manager'].includes(session.actor.role),
        closures:closures.map(row => ({...row,courtName:names.get(row.courtId) || row.courtId}))})
    } catch (e) {
      if (token === this.token) this.setData({error:e.message || '停场记录加载失败'})
    } finally {
      if (token === this.token) this.setData({loading:false})
    }
  },
  changeDate(e) {
    if (this.data.busy) return
    this.setData({date:e.detail.value})
    return this.load()
  },
  toggleForm() {
    if (!this.data.admin || this.data.busy || !this.data.courts.length) return
    this.setData({formOpen:!this.data.formOpen,reason:''})
    if (this.data.formOpen) this.setCourt(0)
  },
  setCourt(index) {
    const court = this.data.courts[index]
    const hours = ui.times.filter(t => t >= court.open && t <= court.close)
    const ends = hours.slice(1)
    this.setData({courtIndex:index,starts:hours.slice(0,-1),ends,startIndex:0,endIndex:ends.length-1})
  },
  changeCourt(e) { this.setCourt(Number(e.detail.value)) },
  changeStart(e) {
    const startIndex = Number(e.detail.value)
    const {courts,courtIndex,starts,ends,endIndex} = this.data
    const choices = starts.slice(startIndex + 1).concat(courts[courtIndex].close)
    this.setData({startIndex,ends:choices,endIndex:Math.max(0,choices.indexOf(ends[endIndex]))})
  },
  input:ui.input,
  block() {
    return ui.guard(this,async () => {
      const d = this.data
      if (!d.admin || !d.formOpen || this.storeId !== api.session().storeId) return
      const court = d.courts[d.courtIndex], start = d.starts[d.startIndex], end = d.ends[d.endIndex]
      const reason = d.reason.trim()
      if (!reason) throw new Error('请填写停场原因')
      if (!await ui.confirm('确认临时停场',court.name+' '+d.date+' '+start+'–'+end+'，已有预订会列入受影响清单。')) return
      const result = await api.call('booking.block',{courtId:court.id,date:d.date,start,end,reason},{storeId:this.storeId})
      await this.load()
      wx.showModal({title:'停场已生效',content:'受影响记录 '+result.affected.length+' 笔。',showCancel:false})
    })
  },
  unblock(e) {
    return ui.guard(this,async () => {
      if (!this.data.admin || this.storeId !== api.session().storeId) return
      if (!await ui.confirm('解除停场','解除后，仍有订单或活动的时段继续显示占用。')) return
      await api.call('booking.unblock',{id:e.currentTarget.dataset.id},{storeId:this.storeId})
      await this.load()
    })
  },
  affected(e) {
    const {id,kind} = e.currentTarget.dataset
    const url = kind === 'booking' ? '/pages/orders/index?id='+encodeURIComponent(id) :
      '/pages/activities/index?date='+this.data.date+'&section='+(kind === 'trial' ? 'trial' : 'activities')+'&id='+encodeURIComponent(id)
    wx.navigateTo({url})
  }
})
