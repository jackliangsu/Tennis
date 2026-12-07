const {withCustomerTheme,syncPageTheme} = require('../../utils/customer-theme')
const api = require('../../utils/api')
const ui = require('../../utils/ui')
const {quoteView} = require('../../utils/customer-commerce')

const statuses = {pending:'待支付',verifying:'支付结果核对中',confirmed:'已确认',cancelled:'已取消'}
const refundNames = {pending:'待退款',refunded:'已退款',failed:'退款未成功，请联系门店核对'}
function present(o) {
  return {...quoteView(o),businessName:ui.business[o.business],state:statuses[o.status] || o.status,
    refundName:refundNames[o.refundStatus],methodName:ui.methodName(o.method),receivedText:ui.money(o.received),
    createdText:ui.dateTime(o.createdAt),refundTime:ui.dateTime(o.refundedAt),expiryText:ui.dateTime(o.expiresAt)}
}

Page(withCustomerTheme({
  data:{rows:[],loading:true,busy:false,registered:true,error:'',selected:'',countdown:''},
  onLoad(options) { this.id = options.id || ''; this.setData({selected:this.id}) },
  async onShow() {
    this.visible = true
    await this.refresh()
    const row = this.data.rows.find(o => o.id === this.data.selected)
    if (!this.visible || this.data.busy || !(row?.wechatSync || (row?.method === 'wechat' && row.refundStatus === 'pending'))) return
    try {
      const result = await api.call('customer.wechatSync',{id:row.id},{storeId:row.storeId})
      if (this.visible && (result.status !== row.status || result.refundStatus !== row.refundStatus)) await this.refresh()
    } catch (_) { /* The order remains visible. The user can retry the channel query from its detail. */ }
  },
  onHide() { this.visible = false; this.stopClock() },
  onUnload() { this.visible = false; this.sequence++; this.stopClock() },
  stopClock() { clearInterval(this.timer); this.timer = null },
  async refresh(more) {
    this.stopClock()
    const seq = this.sequence = (this.sequence || 0) + 1
    const nextPage = more === true ? this.page+1 : 0
    this.setData({loading:true,error:''})
    try {
      const response = await api.call('customer.orders',{id:this.id,page:nextPage},{storeId:''})
      if (seq !== this.sequence) return
      const items = response.rows.map(present)
      const orderStore = this.id && items.find(item => item.id === this.id)?.storeId
      if (orderStore && this.themeStoreId !== orderStore) syncPageTheme(this, orderStore)
      const rows = nextPage ? this.data.rows.concat(items) : items
      this.page = nextPage
      this.offset = (response.serverNow || Date.now()) - Date.now()
      this.setData({rows,loading:false,hasMore:response.hasMore,registered:response.registered,balance:ui.money(response.balance)})
      this.startClock()
    } catch (err) {
      if (seq === this.sequence) this.setData({error:err.message,loading:false})
    }
  },
  startClock() {
    this.stopClock()
    const order = this.data.rows.find(o => o.id === this.data.selected)
    if (this.visible && order?.status === 'confirmed' && order.canCancel) {
      const ms = order.cancelAt-Date.now()-this.offset
      // For long booking windows a future onShow re-evaluates the cutoff against the server.
      if (ms < 2147483647) this.timer = setTimeout(() => this.refresh(),Math.max(0,ms))
    }
    if (!this.visible || !order || order.status !== 'pending') {
      this.setData({countdown:''})
      return
    }
    const update = () => {
      const remaining = Math.ceil((order.expiresAt-Date.now()-this.offset)/1000)
      if (remaining <= 0) { this.stopClock(); this.refresh(); return }
      this.setData({countdown:Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0')})
    }
    this.timer = setInterval(update,1000)
    update()
  },
  more() { return this.refresh(true) },
  toggle(e) {
    const id = e.currentTarget.dataset.id
    this.setData({selected:this.data.selected === id ? '' : id})
    this.startClock()
  },
  find(e) { return this.data.rows.find(o => o.id === e.currentTarget.dataset.id) },
  balance(e) {
    const row = this.find(e)
    return ui.guard(this,async () => {
      if (row.due > 0 && !await ui.confirm('确认余额支付','本单将使用 ¥'+row.dueText+' 会员余额。')) return
      try {
        await api.call('customer.payBalance',{id:row.id},{storeId:row.storeId})
        ui.ok('订单已确认')
      } finally { await this.refresh() }
    })
  },
  wechat(e) {
    const row = this.find(e)
    return ui.guard(this,async () => {
      const options = {storeId:row.storeId}, payload = {id:row.id}
      try {
        const result = await api.call('customer.wechatPay',payload,options)
        if (result.payment) {
          await new Promise((resolve,reject) => wx.requestPayment({...result.payment,success:resolve,
            fail:err => reject(new Error(/cancel/.test(err.errMsg || '') ? '已退出微信支付，可在支付时限内继续付款' : '微信支付未完成，请查询支付结果'))}))
        }
        await api.call('customer.wechatSync',payload,options)
      } finally { await this.refresh() }
    })
  },
  sync(e) {
    const row = this.find(e)
    return ui.guard(this,async () => {
      await api.call('customer.wechatSync',{id:row.id},{storeId:row.storeId})
      await this.refresh()
    })
  },
  cancel(e) {
    const row = this.find(e)
    return ui.guard(this,async () => {
      const prompt = row.status === 'pending' ? '取消后将释放本单锁定的场地或名额。' :
        (row.method === 'balance' ? '¥'+row.receivedText+' 将退回会员余额。' :
         row.method === 'wechat' ? '¥'+row.receivedText+' 将原路退回微信。' : '门店将按原收款方式办理退款。')
      if (!await ui.confirm('取消订单',prompt)) return
      try { await api.call('customer.cancelOrder',{id:row.id},{storeId:row.storeId}) }
      finally { await this.refresh() }
    })
  }
}, page => page.id && page.data.rows.find(row => row.id === page.id)?.storeId))
