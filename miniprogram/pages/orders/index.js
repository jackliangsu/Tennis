const api = require('../../utils/api')
const ui = require('../../utils/ui')

const businesses = ['', 'booking', 'group', 'open', 'event'].map(id => ({id, name:ui.business[id] || '全部业务'}))
const statusNames = {confirmed:'已确认', cancelled:'已取消', pending:'待支付'}
const statuses = ['', 'confirmed', 'cancelled', 'pending'].map(id => ({id,name:statusNames[id] || '全部状态'}))
const refundNames = {pending:'待退款',refunded:'已退款',failed:'微信退款未到账，请核对商户平台'}

function present(order) {
  const value = ui.money
  const canRefundOffline = order.refundStatus === 'pending' && ui.isOfflineMethod(order.method)
  return {
    ...order,
    businessName: ui.business[order.business], statusName: statusNames[order.status],
    methodName:ui.methodName(order.method), canRefundOffline,
    refundName:canRefundOffline ? '待线下实际退款' : refundNames[order.refundStatus] || '',
    receivedText:value(order.received), dueText:value(order.due), originalText:value(order.original),
    savingText:value(order.original - order.due), segments:(order.segments || []).map(s=>({...s,priceText:value(s.price)})),
    cancelByText:ui.dateTime(order.cancelAt), createdText:ui.dateTime(order.createdAt),
    cancelledText:ui.dateTime(order.cancelledAt), refundedText:ui.dateTime(order.refundedAt)
  }
}
Page({
  data: {
    businesses, statuses, businessIndex:0, statusIndex:0, date:ui.today(), keyword:'', rows:[],
    selected:'', loading:true, error:'', note:'', mode:'', busy:false, storeName:''
  },
  onLoad(params = {}) {
    if (params.id) this.setData({keyword:params.id,date:'',selected:params.id})
    else this.setData({
      date:ui.viewDate(params.date),
      businessIndex:Math.max(0,businesses.findIndex(item => item.id === params.business)),
      statusIndex:Math.max(0,statuses.findIndex(item => item.id === params.status))
    })
  },
  onShow() {
    if (!ui.protectedPage()) return
    const s = api.session()
    const store = s.stores.find(v => v.id === s.storeId)
    this.setData({storeName:store ? store.name : ''})
    return this.search()
  },
  input:ui.input,
  filter(e) {
    this.setData({[e.currentTarget.dataset.key]:e.detail.value})
    return this.search()
  },
  clearDate() { this.setData({date:''}); return this.search() },
  async search() {
    const token = this.seq = (this.seq || 0) + 1
    const {businessIndex,statusIndex,date,keyword} = this.data
    this.setData({loading:true,error:'',rows:[],mode:'',note:''})
    try {
      const rows = await api.call('booking.orders',{
        date,business:businesses[businessIndex].id,status:statuses[statusIndex].id,keyword:keyword.trim()
      })
      if (token !== this.seq) return
      this.setData({rows:rows.map(present),loading:false,selected:rows.some(r=>r.id === this.data.selected) ? this.data.selected : ''})
    } catch (err) {
      if (token === this.seq) this.setData({loading:false,error:err.message})
    }
  },
  toggle(e) {
    const id = e.currentTarget.dataset.id
    this.setData({selected:this.data.selected === id ? '' : id,mode:'',note:''})
  },
  chooseCancel(e) { this.setData({mode:e.currentTarget.dataset.mode,note:''}) },
  closeCancel() { this.setData({mode:'',note:''}) },
  cancel() {
    return ui.guard(this,async () => {
      const row = this.data.rows.find(o => o.id === this.data.selected)
      const by = this.data.mode
      if (!row || !['store','customer'].includes(by)) return
      const reason = this.data.note.trim()
      if (by === 'store' && !reason) throw new Error('请填写门店主动取消的原因')
      let refund = ''
      if (row.method === 'balance') refund = '将自动退回会员余额。'
      if (ui.isOfflineMethod(row.method)) refund = '取消后请按原收款方式实际退款，再登记结果。'
      if (!await ui.confirm('确认取消订单',row.customerName + ' · ' + row.title + '，实付 ¥' + row.receivedText + '。' + refund)) return
      await api.call('booking.cancel',{id:row.id,by,reason})
      await this.search()
      ui.ok('订单已取消')
    })
  },
  refund(e) {
    const id = e.currentTarget.dataset.id
    return ui.guard(this,async () => {
      const row = this.data.rows.find(o => o.id === id)
      if (!row || !row.canRefundOffline || !await ui.confirm('登记线下退款','请确认已在线下向' + row.customerName + '退还 ¥' + row.receivedText + '。')) return
      await api.call('booking.refund',{id})
      await this.search()
      ui.ok('实际退款已登记')
    })
  }
})
