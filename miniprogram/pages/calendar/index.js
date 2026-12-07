const api = require('../../utils/api')
const ui = require('../../utils/ui')
const {availableEnds,buildCourtGrid} = require('../../utils/court-slots')
Page({
  data:{loading:true,error:'',rows:[],courts:[],kindLegend:[],date:ui.today(),actor:null},
  onLoad(options = {}) {
    const slotMode = ['activity','trial'].includes(options.mode) ? options.mode : ''
    const slotTitle = slotMode === 'trial' ? '选择体验课时段' : '选择活动时段'
    this.setData({date:ui.viewDate(options.date),slotMode,slotTitle})
    if (slotMode) wx.setNavigationBarTitle({title:slotTitle})
  },
  onShow() { this.connect() },
  async connect() {
    this.setData({loading:true,error:''})
    try {
      const session = await api.open()
      if (!ui.protectedPage()) return
      if (this.data.slotMode) {
        const store = session.stores.find(s => s.id === session.storeId)
        const trial = this.data.slotMode === 'trial'
        if (!store || store.enabled === false || (!trial && !['merchant','manager'].includes(session.actor.role))) {
          const error = trial ? '请选择已启用的门店安排体验课' : '请选择已启用的门店并使用管理员账号发布场次'
          this.setData({actor:null,loading:false,selection:null,error})
          return
        }
      }
      this.storeId = session.storeId
      this.setData({actor:session.actor})
      await this.refresh()
    } catch (err) {
      this.setData({error:err.message,loading:false})
    }
  },
  async refresh() {
    const token = this.token = (this.token || 0)+1
    this.setData({loading:true,error:'',rows:[],courts:[],selection:null})
    const {date,slotMode}=this.data
    try {
      const schedule=await api.call('booking.calendar',{date})
      if(token!==this.token) return
      const courts=schedule.courts
      this.setData({courts,...buildCourtGrid(courts,date,slotMode),loading:false})
    } catch(err) {if(token===this.token) this.setData({error:err.message,loading:false})}
  },
  date(e){this.setData({date:e.detail.value});this.refresh()},
  shift(e){const ms=Date.parse(this.data.date+'T12:00:00+08:00')+Number(e.currentTarget.dataset.days)*86400000;this.setData({date:new Date(ms).toISOString().slice(0,10)});this.refresh()},
  viewPrices(){wx.navigateTo({url:'/pages/courts/index?tab=prices&from=calendar'})},
  slot(e){
    const {row,col}=e.currentTarget.dataset
    const slot=this.data.rows[row]?.cells[col]
    if (!slot || this.data.loading) return
    if (this.data.slotMode) {
      if (slot.status !== 'free') return wx.showToast({title:'请选择空闲时段',icon:'none'})
      const court = this.data.courts[col]
      const ends = availableEnds(court.slots,slot.start,false)
      if (ends.length) this.setData({selection:{courtId:court.id,courtName:court.name,start:slot.start,end:ends[0]},ends,endIndex:0})
      return
    }
    if(slot.status==='free' && slot.price!=null) {
      wx.navigateTo({url:'/pages/checkout/index?courtId='+encodeURIComponent(slot.courtId)+'&date='+this.data.date+'&start='+slot.start})
    } else if(slot.kind==='booking' && slot.refId) {
      wx.navigateTo({url:'/pages/orders/index?id='+encodeURIComponent(slot.refId)})
    } else if(slot.refId) {
      const section=slot.kind==='trial'?'trial':'activity'
      wx.navigateTo({url:'/pages/activities/index?section='+section+'&date='+this.data.date+'&id='+encodeURIComponent(slot.refId)})
    } else {
      wx.showToast({title:slot.status==='free'?'先在场地管理设置价格':slot.label,icon:'none'})
    }
  },
  changeActivityEnd(e) {
    const index = Number(e.detail.value)
    if (this.data.selection && this.data.ends[index]) this.setData({endIndex:index,'selection.end':this.data.ends[index]})
  },
  confirmActivitySlot() {
    const {selection,date} = this.data
    if (!selection || this.data.loading || this.returning) return
    if (this.storeId !== api.session().storeId || Date.parse(date+'T'+selection.start+':00+08:00') <= Date.now()) {
      wx.showToast({title:this.data.slotMode === 'trial' ? '请重新选择体验课时段' : '请重新选择活动时段',icon:'none'})
      return this.connect()
    }
    this.returning = true
    const channel = this.getOpenerEventChannel()
    channel.emit('activitySlot',{...selection,date,storeId:this.storeId})
    wx.navigateBack({fail:() => { this.returning = false }})
  },
  cancelSelection() { wx.navigateBack() }
})
