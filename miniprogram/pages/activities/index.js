const api = require('../../utils/api')
const ui = require('../../utils/ui')

const kinds = [{id:'group',name:'团课'},{id:'open',name:'畅打'},{id:'event',name:'赛事'}]
const trialStates = [{id:'',name:'全部状态'},{id:'scheduled',name:'已安排'},{id:'completed',name:'已完成'},{id:'absent',name:'缺席'},{id:'cancelled',name:'已取消'}]
const orderStates = {pending:'待支付', confirmed:'已报名', cancelled:'已取消'}
const times = Array.from({length:48}, (_, i) => ('0' + Math.floor(i / 2)).slice(-2) + (i % 2 ? ':30' : ':00'))

const {today, money, cents, dateTime:chinaMinute, notice:showError, confirm} = ui
function chooseLabel(items,id) { return (items.find(item => item.id === id) || {}).name || '' }
function refundState(order) {
  const canRefundOffline = order.refundStatus === 'pending' && ui.isOfflineMethod(order.method)
  const labels = {pending:'待退款', refunded:'已退款'}
  return {canRefundOffline, refundText:canRefundOffline ? '待线下实际退款' : labels[order.refundStatus] || ''}
}
function viewActivity(a) {
  let state = a.accepting ? (a.available ? '报名中' : '已满员') : '已截止'
  if (a.signupPaused) state = '暂停报名'
  if (a.status === 'cancelled') state = '已取消'
  if (a.status === 'closing') state = '办理取消中'
  return {...a, typeText:chooseLabel(kinds,a.kind), state, feeText:money(a.fee)}
}
function formFor(date, kind = 'group') {
  return {date,title:'',kind,courtId:'',courtName:'',coachId:'',coachName:'',
    start:'09:00',end:'10:00',fee:'',capacity:'',minPeople:'',cutoffDate:'',cutoffTime:'',
    guestName:'',guestPhone:'',query:'',memberId:'',memberName:'',received:'',note:'',reason:''}
}

Page({
  data:{kinds, times, endTimes:times.concat(['24:00']), methods:ui.offlineMethods, methodIndex:0, trialStates,
    section:'activities',date:'',editor:'',admin:false,loading:false,working:false,
    activities:[],trials:[],arranged:0,attended:0,courts:[],coaches:[],filterCoaches:[],
    coachFilter:'',coachFilterName:'全部教练',statusFilter:'',statusFilterName:'全部状态',
    activity:null,orders:[],confirmedOnly:false,form:{},person:'guest',members:[],quote:null,busyRows:null},

  onLoad(query) {
    this.linkId = query.id || ''
    const section = ['trial','trials'].includes(query.section) ? 'trial' : 'activities'
    const kind = section === 'activities' && kinds.find(item => item.id === query.kind)
    const listTitle = section === 'trial' ? ui.business.trial : (kind ? kind.name + '场次' : '活动场次')
    wx.setNavigationBarTitle({title:listTitle})
    this.setData({date:/^\d{4}-\d{2}-\d{2}$/.test(query.date || '') ? query.date : today(),section,listTitle,kindFilter:kind ? kind.id : ''})
  },
  async onShow() { if (ui.protectedPage()) await this.refresh() },
  async onPullDownRefresh() { try { await this.refresh() } finally { wx.stopPullDownRefresh() } },
  async refresh() {
    const serial = this.sequence = (this.sequence || 0) + 1
    try {
      const session = api.session()
      if (!session || !session.actor || !session.storeId) throw new Error('请先在工作台选择门店')
      if (this.store !== session.storeId) this.setData({editor:'',activity:null,coachFilter:'',coachFilterName:'全部教练'})
      this.store = session.storeId
      this.setData({loading:true,admin:['merchant','manager'].includes(session.actor.role)})
      const options = await api.call('activities.options')
      const date = this.data.date
      if (serial !== this.sequence) return
      const storeEnabled = options.storeEnabled !== false
      const filterCoaches = [{id:'',name:'全部教练'}, ...(options.filterCoaches || options.coaches)]
      const common = {storeEnabled,courts:options.courts,coaches:options.coaches,filterCoaches,
        coachFilterName:chooseLabel(filterCoaches,this.data.coachFilter)}
      if (['create','createTrial'].includes(this.data.editor) && this.data.form.coachId &&
        !options.coaches.some(coach => coach.id === this.data.form.coachId)) {
        common['form.coachId'] = ''
        common['form.coachName'] = ''
        common.busyRows = null
      }
      if (!storeEnabled && ['create','enroll','createTrial'].includes(this.data.editor)) common.editor = ''
      if (!this.data.admin && this.data.editor === 'create') common.editor = ''
      if (this.data.section === 'activities') {
        const rows = await api.call('activities.list',{date})
        if (serial !== this.sequence) return
        const {kindFilter} = this.data
        const visible = kindFilter ? rows.filter(row => row.kind === kindFilter && row.status === 'open') : rows
        this.setData({...common,activities:visible.map(viewActivity)})
        const focus = this.linkId || (this.data.activity && this.data.activity.id)
        this.linkId = ''
        if (focus) await this.loadRoster(focus, serial)
      } else {
        const result = await api.call('activities.trialList',{date,coachId:this.data.coachFilter,status:this.data.statusFilter})
        if (serial !== this.sequence) return
        const focus = this.linkId
        this.linkId = ''
        const target = result.rows.find(row => row.id === focus)
        this.setData({...common, focusId:target ? target.id : '',trials:result.rows.map(r=>({...r,...refundState(r),state:chooseLabel(trialStates,r.status),feeText:money(r.received)})),
          arranged:result.arranged,attended:result.attended}, () => {
          if (target) wx.pageScrollTo({selector:'#trial-focus',duration:200})
          else if (focus) wx.showToast({title:'当前日期未找到该体验课',icon:'none'})
        })
      }
    } catch(e) { if(serial === this.sequence) showError(e) }
    finally { if(serial === this.sequence) this.setData({loading:false}) }
  },
  dateChange(e) {
    this.setData({date:e.detail.value,editor:'',activity:null})
    this.refresh()
  },
  filterChange(e) {
    const coach = e.currentTarget.dataset.key === 'coach'
    const item = (coach ? this.data.filterCoaches : trialStates)[Number(e.detail.value)]
    this.setData(coach ? {coachFilter:item.id,coachFilterName:item.name} : {statusFilter:item.id,statusFilterName:item.name})
    this.refresh()
  },
  async selectActivity(e) {
    try { await this.loadRoster(e.currentTarget.dataset.id, this.sequence) }
    catch(err) { showError(err) }
  },
  async loadRoster(id, serial) {
    const token = this.rosterToken = (this.rosterToken || 0) + 1
    const detail = await api.call('activities.roster',{id})
    if (serial !== this.sequence || token !== this.rosterToken) return
    const orders = detail.orders.map(o=>({...o,...refundState(o),state:orderStates[o.status] || o.status,displayName:o.customerName || o.guestName || o.memberId || '散客',
      cancelTime:chinaMinute(o.cancelAt),methodName:ui.methodName(o.method),amountText:money(o.received)}))
    this.setData({activity:viewActivity(detail.activity),orders,editor:'',confirmedOnly:false})
  },
  closeDetail() {
    this.rosterToken = (this.rosterToken || 0) + 1
    this.setData({activity:null,editor:''})
  },
  toggleConfirmed() { this.setData({confirmedOnly:!this.data.confirmedOnly}) },
  openEditor(e) {
    const editor = e.currentTarget.dataset.type
    if (editor === 'create' || editor === 'createTrial') return this.selectActivitySlot()
    const form = formFor(this.data.date)
    const court = this.data.courts[0], coach = this.data.coaches[0]
    if(court) Object.assign(form,{courtId:court.id,courtName:court.name})
    if(coach) Object.assign(form,{coachId:coach.id,coachName:coach.name})
    this.setData({editor,form,person:'guest',methods:ui.offlineMethods,methodIndex:0,members:[],quote:null,busyRows:null,target:e.currentTarget.dataset.id || ''})
  },
  selectActivitySlot() {
    const trial = this.data.section === 'trial'
    const editor = trial ? 'createTrial' : 'create'
    if (this.data.working || !this.data.storeEnabled || (!trial && !this.data.admin)) return
    const storeId = this.store
    const draft = this.data.editor === editor ? this.data.form : null
    wx.navigateTo({
      url:'/pages/calendar/index?mode=' + (trial ? 'trial' : 'activity') + '&date=' + (draft ? draft.date : this.data.date),
      events:{activitySlot:slot => {
        if (slot.storeId !== storeId || api.session().storeId !== storeId) return
        const coach = draft ? this.data.coaches.find(row => row.id === draft.coachId) : this.data.coaches[0]
        const form = {...(draft || formFor(slot.date,this.data.kindFilter || 'group')),coachId:coach?.id || '',coachName:coach?.name || ''}
        if (trial && !draft) form.received = '0'
        this.setData({editor,busyRows:null,...(trial ? {methods:ui.offlineMethods,methodIndex:0} : {}),form:{...form,date:slot.date,courtId:slot.courtId,
          courtName:slot.courtName,start:slot.start,end:slot.end}})
      }},
      fail:() => showError(new Error('无法打开场地日历，请重试'))
    })
  },
  closeEditor() { this.setData({editor:''}) },
  input(e) {
    const key = e.currentTarget.dataset.key
    this.setData({['form.' + key]: e.detail.value})
    if(key === 'date') this.setData({busyRows:null})
    if(['guestName','guestPhone','query'].includes(key)) this.setData({quote:null})
    if(key==='query') this.setData({'form.memberId':'','form.memberName':'',members:[]})
  },
  choose(e) {
    const key = e.currentTarget.dataset.key
    const i = Number(e.detail.value)
    if(key === 'courtId' || key === 'coachId') {
      const row = (key === 'courtId' ? this.data.courts : this.data.coaches)[i]
      if(row) this.setData({['form.'+key]:row.id,['form.' + (key === 'courtId' ? 'courtName':'coachName')]:row.name,busyRows:null})
    } else if(key === 'method') {
      if (this.data.methods[i]) this.setData({methodIndex:i})
    } else if(key === 'start' || key === 'end' || key === 'cutoffTime') {
      const options = key === 'end' ? this.data.endTimes : times
      this.setData({['form.'+key]:options[i]})
    }
  },
  pickKind(e) { this.setData({'form.kind':e.currentTarget.dataset.id}) },
  pickPerson(e) {
    const person = e.currentTarget.dataset.id
    this.setData({person, quote:null, methods:person === 'member' ? ui.methods : ui.offlineMethods, methodIndex:0})
  },
  async searchMember() {
    try {
      const query = this.data.form.query.trim()
      if(!query) throw new Error('请填写用户姓名或会员编号')
      const members = await api.call('management.members',{query})
      if(this.data.form.query.trim() !== query) return
      this.setData({members})
      if(!members.length) wx.showToast({title:'未找到用户',icon:'none'})
    } catch(e) { showError(e) }
  },
  pickMember(e) {
    const m = this.data.members[Number(e.currentTarget.dataset.index)]
    this.setData({'form.memberId':m.id,'form.memberName':m.name + ' · ' + m.number,members:[],quote:null})
  },
  async checkCoach() {
    try {
      const {coachId,date} = this.data.form
      if(!coachId) throw new Error('请先选择本店教练')
      const rows = await api.call('activities.busy',{coachId,date})
      if(coachId === this.data.form.coachId && date === this.data.form.date) this.setData({busyRows:rows})
    } catch(e) { showError(e) }
  },
  enrollee() {
    const f = this.data.form
    if(this.data.person === 'member' && !f.memberId) throw new Error('请先选择关联用户')
    return {id:this.data.activity.id,memberId:this.data.person === 'member' ? f.memberId : '',guestName:f.guestName,guestPhone:f.guestPhone}
  },
  async previewFee() {
    try {
      const p = this.enrollee()
      const q = await api.call('activities.quote',p)
      if(JSON.stringify(this.enrollee()) !== JSON.stringify(p)) return
      this.setData({quote:{...q,originalText:money(q.original),dueText:money(q.due),cancelTime:chinaMinute(q.cancelAt)}})
    } catch(e) { showError(e) }
  },
  async save(e) {
    if(this.data.working) return
    this.setData({working:true})
    try {
      const op = e.currentTarget.dataset.op, f = this.data.form
      const id = e.currentTarget.dataset.id || this.data.target
      if(op === 'create') {
        if (this.data.editor !== 'create' || this.store !== api.session().storeId || !f.courtId) throw new Error('请先在本店日历选择活动时段')
        await api.call('activities.create',{...f,capacity:Number(f.capacity),minPeople:f.kind==='event'?0:Number(f.minPeople),fee:cents(f.fee)})
      } else if(op === 'enroll') {
        if(!this.data.quote) throw new Error('请先核对报名费')
        const method = this.data.methods[this.data.methodIndex].id
        const due = this.data.quote.due
        await api.call('activities.enroll',{...this.enrollee(),method,received:due,expectedDue:due})
      } else if(op === 'createTrial') {
        if (this.data.editor !== op || this.store !== api.session().storeId || !f.courtId) throw new Error('请先在本店日历选择体验课时段')
        await api.call('activities.createTrial',{...f,method:'offline',received:cents(f.received)})
      } else if(op === 'cancel') {
        if(!(await confirm('取消整场活动','将关闭报名、释放场地，并逐笔办理取消。线下收款需在实际退款后登记。'))) return
        let result
        do { result = await api.call('activities.cancel',{id:this.data.activity.id,reason:f.reason}) } while (!result.done)
      } else if(op === 'proceed') {
        if(!(await confirm('确认继续举行','报名人数低于最低人数，仍照常举行本场活动？'))) return
        await api.call('activities.proceed',{id:this.data.activity.id})
      } else if(op === 'cancelTrial') {
        if(!(await confirm('取消体验课','取消后将释放场地与教练时段。'))) return
        await api.call('activities.trialStatus',{id,status:'cancelled',reason:f.reason})
      } else if(op === 'refundTrial' || op === 'refundOrder') {
        const isTrial = op === 'refundTrial'
        const record = (isTrial ? this.data.trials : this.data.orders).find(row => row.id === id)
        if(!record || !record.canRefundOffline) return
        if(!(await confirm('实际退款登记','请确认已将此单实收全额退还给原付款人。'))) return
        await api.call(isTrial ? 'activities.refundTrial' : 'booking.refund',{id})
      } else if(op === 'cancelOrder') {
        await api.call('booking.cancel',{id,reason:f.reason,by:f.cancelMode || 'customer'})
      }
      this.setData(op === 'create' || op === 'createTrial' ? {editor:'',date:f.date} : {editor:''})
      wx.showToast({title:'已办理',icon:'success'})
      await this.refresh()
    } catch(err) { showError(err) }
    finally { this.setData({working:false}) }
  },
  pickCancelMode(e) { this.setData({'form.cancelMode':e.currentTarget.dataset.id}) }
})
