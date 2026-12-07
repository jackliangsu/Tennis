const {withCustomerTheme} = require('../../utils/customer-theme')
const api = require('../../utils/api')
const ui = require('../../utils/ui')
const {quoteView,checkout} = require('../../utils/customer-commerce')

const filters = [{id:'',name:'全部'},...['group','open','event'].map(id => ({id,name:ui.business[id]}))]
Page(withCustomerTheme({
  data:{filters,type:'',activityId:'',loading:true,busy:false,error:'',rows:[],detail:null},
  onLoad(options) {
    this.storeId = options.storeId || ''
    this.setData({activityId:options.activityId || '',type:filters.some(f => f.id === options.type) ? options.type : ''})
  },
  onShow() { return this.refresh() },
  async refresh() {
    const revision = this.revision = (this.revision || 0)+1
    const {activityId,type} = this.data
    this.setData({loading:true,rows:[],detail:null,error:''})
    try {
      if (activityId) {
        const detail = await api.call('customer.activity',{id:activityId},{storeId:this.storeId})
        if (revision === this.revision) this.setData({storeName:detail.storeName,loading:false,
          detail:{...quoteView(detail),businessName:ui.business[detail.kind],cutoffText:ui.dateTime(detail.cutoffAt)}})
      } else {
        const list = await api.call('customer.activities',{type},{storeId:this.storeId})
        if (revision === this.revision) this.setData({loading:false,storeName:list.storeName,rows:list.rows.map(row =>
          ({...row,businessName:ui.business[row.kind],feeText:ui.money(row.fee)}))})
      }
    } catch (err) { if (revision === this.revision) this.setData({loading:false,error:err.message}) }
  },
  choose(e) { this.setData({type:e.currentTarget.dataset.type,activityId:''}); return this.refresh() },
  open(e) {
    wx.navigateTo({url:'/pages/customer-activities/index?storeId='+encodeURIComponent(this.storeId)+'&activityId='+encodeURIComponent(e.currentTarget.dataset.id)})
  },
  submit() {
    return ui.guard(this,async () => {
      const detail = this.data.detail
      if (!detail) return
      if (!detail.registered) return this.selectComponent('#registration-prompt').openPrompt()
      try {
        const order = await api.call('customer.holdActivity',{id:detail.id,expectedDue:detail.due},{storeId:this.storeId})
        checkout(order.id, this.storeId)
      } catch (err) {
        if (err.definitive) await this.refresh()
        throw err.definitive ? err : new Error('未收到订单结果，请再次提交以取回原订单，或在个人中心查看我的订单')
      }
    })
  }
}))
