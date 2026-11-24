const api = require('../../utils/api')
const ui = require('../../utils/ui')
const statusName = {free:'可订',occupied:'已占用',held:'待支付',blocked:'停用'}
Page({
  data:{loading:true,error:'',rows:[],courts:[],closures:[],date:ui.today(),actor:null,reason:'',busy:false},
  onLoad(options = {}) { this.setData({date:ui.viewDate(options.date)}) },
  onShow() { this.connect() },
  async connect() {
    this.setData({loading:true,error:''})
    try {
      const session = await api.open()
      if (!ui.protectedPage()) return
      this.setData({actor:session.actor})
      await this.refresh()
    } catch (err) {
      this.setData({error:err.message,loading:false})
    }
  },
  async refresh() {
    const token = this.token = (this.token || 0)+1
    this.setData({loading:true,error:'',rows:[],closures:[],courts:[],blockOpen:false})
    const date=this.data.date
    try {
      const [schedule,closures]=await Promise.all([api.call('booking.calendar',{date}),api.call('booking.closures',{date})])
      if(token!==this.token) return
      const courts=schedule.courts
      const allTimes=[...new Set(courts.flatMap(c=>c.slots.map(s=>s.start)))].sort()
      const maps=courts.map(c=>new Map(c.slots.map(s=>[s.start,s])))
      const counts={free:0,occupied:0,blocked:0,held:0}
      const rows=allTimes.map(start=>({start,cells:courts.map((c,i)=>{
        const slot=maps[i].get(start)
        if (!slot) return {courtId:c.id,status:'closed',label:'未开放'}
        if(slot.status==='free' && Date.parse(date+'T'+slot.start+':00+08:00')<=Date.now())return {...slot,courtId:c.id,status:'closed',label:'已过时'}
        if(slot.status==='free' && slot.price==null)return {...slot,courtId:c.id,status:'closed',label:'未定价'}
        counts[slot.status]++
        return {...slot,courtId:c.id,label:slot.status==='free' ? (slot.price==null?'未定价':'¥'+ui.money(slot.price).replace(/\.00$/,'')) : slot.title || statusName[slot.status]}
      })}))
      this.setData({courts,rows,counts,closures,gridWidth:62+courts.length*112,loading:false,
        blockCourt:0,blockStart:ui.times.indexOf(courts[0]?.open || '08:00'),blockEnd:ui.times.indexOf(courts[0]?.close || '22:00')})
    } catch(err) {if(token===this.token) this.setData({error:err.message,loading:false})}
  },
  date(e){this.setData({date:e.detail.value});this.refresh()},
  shift(e){const ms=Date.parse(this.data.date+'T12:00:00+08:00')+Number(e.currentTarget.dataset.days)*86400000;this.setData({date:new Date(ms).toISOString().slice(0,10)});this.refresh()},
  viewPrices(){wx.navigateTo({url:'/pages/courts/index?tab=prices&from=calendar'})},
  slot(e){
    const slot=this.data.rows[e.currentTarget.dataset.row].cells[e.currentTarget.dataset.col]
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
  toggleBlock(){this.setData({blockOpen:!this.data.blockOpen,times:ui.times,reason:''})},
  input:ui.input,
  block(){ui.guard(this,async()=>{
    const d=this.data,court=d.courts[Number(d.blockCourt)]
    if(!court || !d.reason.trim()) throw new Error('请填写停场原因')
    if(!await ui.confirm('确认临时停场',court.name+' '+d.date+' '+ui.times[d.blockStart]+'–'+ui.times[d.blockEnd]+'，已有预订会列入受影响清单。'))return
    const result=await api.call('booking.block',{courtId:court.id,date:d.date,start:ui.times[d.blockStart],end:ui.times[d.blockEnd],reason:d.reason})
    await this.refresh();wx.showModal({title:'停场已生效',content:'受影响记录 '+result.affected.length+' 笔，可在下方逐笔查看。',showCancel:false})
  })},
  unblock(e){ui.guard(this,async()=>{if(await ui.confirm('解除停场','解除后，仍有订单或活动的时段继续显示占用。')){
    await api.call('booking.unblock',{id:e.currentTarget.dataset.id});await this.refresh()
  }})},
  affected(e){const {id,kind}=e.currentTarget.dataset
    wx.navigateTo({url:kind==='booking'?'/pages/orders/index?id='+encodeURIComponent(id):'/pages/activities/index?date='+this.data.date+'&section='+(kind==='trial'?'trial':'activity')+'&id='+encodeURIComponent(id)})
  }
})
