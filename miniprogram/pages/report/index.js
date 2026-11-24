const api = require('../../utils/api')
const ui = require('../../utils/ui')

const businesses = ['booking','group','open','event','trial','balanceAdjust','membership','courseGrant','courseRevoke','courseAdjust']
  .map(id => ({id,name:ui.business[id]}))
const methods = [{id:'',name:'全部方式'},...ui.methods]
const kindIds = ['wechat','offline','balance','refund','adjust']
const statuses = {confirmed:'已确认',cancelled:'已取消',scheduled:'已安排',completed:'已完成',absent:'缺席',pending:'待支付'}
const stateFields = {balance:'余额',levelId:'会员等级',expiresOn:'到期日',startsOn:'发放日',remainingHours:'剩余课时',revoked:'已收回',number:'会员编号',name:'称呼'}

function offlineReport(report) {
  const entries = report.entries.filter(ui.isOfflineEntry)
  const totals = Object.fromEntries(kindIds.map(id => [id, 0]))
  for (const entry of entries) {
    if (Object.prototype.hasOwnProperty.call(totals, entry.kind)) totals[entry.kind] += entry.amount
  }
  return {entries, totals}
}
function formatState(state,levels) {
  if (!state) return ''
  return Object.entries(state).map(([field,val]) => {
    let text = val
    if (field === 'balance') text = '¥' + ui.money(val)
    if (field === 'revoked') text = val ? '是' : '否'
    if (field === 'levelId') text = levels[val] || val || '普通用户'
    return (stateFields[field] || field) + '　' + String(text)
  }).join('\n')
}
function traceFields(result,levels,entry) {
  const {type,record:r} = result
  const fields = []
  const add = (name,value) => { if (value !== '' && value != null) fields.push({name,value:String(value)}) }
  add('业务记录号',r.refId || r.id)
  if (type === 'order' || type === 'trial') {
    add('业务',r.title)
    add('顾客',r.customerName || r.guestName)
    add('服务时间',r.date + '　' + r.start + '–' + r.end)
    add('状态',statuses[r.status] || r.status)
    add('场地',r.courtName)
    add('教练',r.coachName)
    if (type === 'order') {
      add('原价','¥' + ui.money(r.original))
      add('应收','¥' + ui.money(r.due))
    }
    add('成交金额','¥' + ui.money(r.received))
    const method = r.method || entry.method
    add('收款方式',ui.methodName(method,entry.kind))
    add('取消原因',r.cancelReason || r.reason)
    if (r.refundStatus === 'pending') add('退款',ui.isOfflineEntry({method,kind:entry.kind}) ? '待线下实际退款' : '待退款')
    if (r.refundStatus === 'refunded') add('退款','已退款　' + ui.dateTime(r.refundedAt))
  } else {
    add('业务',ui.business[r.business] || r.business)
    add('会员账户',r.memberId)
    add('个人课程',r.holdingId)
    add('变更前',formatState(r.before,levels))
    add('变更后',formatState(r.after,levels))
    add('办理原因',r.note)
  }
  add('经办人',r.actorName)
  add('办理时间',ui.dateTime(r.createdAt))
  return fields
}

Page({
  data: {
    date:ui.today(), stores:[], storeIndex:0, businesses:[{id:'',name:'全部业务'},...businesses],
    businessIndex:0, methods, methodIndex:0, totals:[], entries:[], loading:true, error:'', traceId:'', fields:[]
  },
  onLoad(options = {}) {
    const merchantReport = options.section === 'merchant'
    this.setData({date:ui.viewDate(options.date), merchantReport, checking:merchantReport})
    if (merchantReport) wx.setNavigationBarTitle({title:'跨店日报'})
  },
  async onShow() {
    const {merchantReport} = this.data
    if (merchantReport) {
      this.seq = (this.seq || 0) + 1
      this.setData({checking:true, stores:[], totals:[], entries:[], fields:[], error:''})
      try { await api.open() }
      catch (err) { this.setData({error:err.message}); return }
    }
    if (!ui.protectedPage()) return
    const {actor,stores,storeId} = api.session()
    if (actor.role === 'desk' || (merchantReport && actor.role !== 'merchant')) {
      this.setData({checking:false,unauthorized:true,loading:false,stores:[],entries:[],totals:[],fields:[]})
      return
    }
    const accessible = merchantReport ? [{id:'',name:'全部门店'},...stores] : stores.filter(store => store.id === storeId)
    const selected = merchantReport ? this.currentStore || '' : storeId
    const index = Math.max(0,accessible.findIndex(s => s.id === selected))
    this.setData({checking:false,unauthorized:false,stores:accessible,storeIndex:index})
    return this.refresh()
  },
  filter(e) {
    const key = e.currentTarget.dataset.key
    this.setData({[key]:e.detail.value})
    if (key === 'storeIndex') this.currentStore = this.data.stores[e.detail.value].id
    return this.refresh()
  },
  async refresh() {
    const seq = this.seq = (this.seq || 0) + 1
    const d = this.data, store = d.stores[d.storeIndex]
    if (d.unauthorized || !store) return
    const options = {storeId:store.id || api.session().storeId}
    this.setData({loading:true,error:'',traceId:'',fields:[],entries:[],totals:[]})
    try {
      const method = d.methods[d.methodIndex].id
      const filterLegacyOffline = method === 'offline' && !api.session().unifiedOfflinePayments
      const report = await api.call('booking.report',{
        date:d.date,allStores:!store.id,business:d.businesses[d.businessIndex].id,method:filterLegacyOffline ? '' : method,
        ...(d.merchantReport ? {merchantScope:true} : {})
      },options)
      if (seq !== this.seq) return
      const result = filterLegacyOffline ? offlineReport(report) : report
      const names = Object.fromEntries(d.stores.map(s=>[s.id,s.name]))
      const entries = result.entries.map(e=>({...e,kindName:ui.kinds[e.kind],businessName:ui.business[e.business] || e.business,
        methodName:ui.methodName(e.method,e.kind),storeName:names[e.storeId],amountText:ui.money(e.amount),time:ui.dateTime(e.createdAt)}))
      const totals = kindIds.map(id=>({id,name:ui.kinds[id],amount:ui.money(result.totals[id])}))
      this.setData({totals,entries,loading:false})
    } catch (err) {
      if (seq === this.seq) this.setData({loading:false,error:err.message})
    }
  },
  async trace(e) {
    const id = e.currentTarget.dataset.id
    if (this.data.traceId === id) {
      this.setData({traceId:'',fields:[]})
      return
    }
    const entry = this.data.entries.find(item => item.id === id)
    if (!entry) return
    const seq = this.seq
    this.setData({traceId:id,fields:[],traceError:'',traceLoading:true})
    try {
      const result = await api.call('booking.trace',{refId:entry.refId,storeId:entry.storeId,business:entry.business,
        ...(this.data.merchantReport ? {merchantScope:true} : {})},{storeId:entry.storeId})
      let levels = {}
      if (result.type === 'change' && entry.business === 'membership') {
        const config = await api.call('management.config',{}, {storeId:entry.storeId})
        levels = Object.fromEntries(config.levels.map(l => [l.id,l.name]))
      }
      if (this.seq !== seq || this.data.traceId !== id) return
      this.setData({fields:traceFields(result,levels,entry),traceLoading:false})
    } catch (err) {
      if (this.seq === seq && this.data.traceId === id) this.setData({traceError:err.message,traceLoading:false})
    }
  }
})
