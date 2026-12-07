const api = require('../../utils/api')
const { isMerchantTab } = require('../../utils/navigation')
const { money, cents, today, confirm, protectedPage, methodName, guard } = require('../../utils/ui')

const {editor, editableBlocks, pickImage, cancelled, uploadImage, uploadBlocks} = require('../../utils/content-editor')

const labels = {
  register: '登记会员', adjustBalance: '调整余额', setMembership: '调整等级', grant: '发放课程',
  adjustHolding: '调整课时或有效期', revoke: '收回课程', saveLevel: '会员等级规则',
  saveRules: '预订及取消规则', saveCourse: '正式课程设置', saveAdmin: '管理授权', saveDesk: '维护门店前台',
  saveCoach: '教练设置', saveStore: '门店管理', balanceAdjust: '余额调整', membership: '会员等级调整',
  bindCoach: '教学授权', lessonBook: '排课扣课', lessonCancel: '取消退课', courseGrant: '课程发放', courseRevoke: '课程收回', courseAdjust: '课程调整',
  balance: '余额消费',
  offline: '线下实收', refund: '退款', adjust: '余额调整', wechat: '微信实收',
  booking: '订场', group: '团课', open: '畅打', event: '赛事', desk: '前台', manager: '门店管理员', merchant: '商户管理员'
}
const logLabels = {
  'home.save': '保存首页运营内容',
  'management.saveStaff': '人员权限',
  'management.enableCoach': '启用教练', 'management.disableCoach': '停用教练',
  'management.enableStore': '启用门店', 'management.disableStore': '停用门店',
  'system.bootstrap': '绑定首位管理员', 'system.sample': '导入体验资料',
  'booking.saveCourt': '维护场地', 'booking.savePrice': '设置价格', 'booking.removePrice': '删除价格',
  'booking.block': '临时停场', 'booking.unblock': '解除停场', 'booking.create': '前台代订',
  'booking.cancel': '取消订单', 'booking.refund': '登记实际退款',
  'activities.create': '发布活动', 'activities.enroll': '前台代报名', 'activities.cancel': '整场取消',
  'activities.proceed': '确认开课', 'activities.createTrial': '安排体验课',
  'activities.trialStatus': '更新体验课状态', 'activities.refundTrial': '登记体验课退款'
}
const tabTitles = {
  members: '会员档案', store: '门店管理', courts: '场地管理', coaches: '教练管理', courses: '课程管理',
  staff: '门店前台', rules: '商户规则', ruleView: '规则查看',
  people: '管理授权', merchantAudit: '操作日志'
}

function initialTab(query) {
  if (query.tab === 'audit') return 'merchantAudit'
  if (query.section === 'merchant') return isMerchantTab(query.tab) && tabTitles[query.tab] ? query.tab : 'store'
  if (query.section === 'members') return 'members'
  const tab = query.tab === 'settings' ? 'courts' : query.tab
  if (query.section === 'settings' && (!tab || tab === 'members')) return 'courts'
  if (Object.prototype.hasOwnProperty.call(tabTitles, tab)) return tab
  return query.section === 'settings' ? 'courts' : 'members'
}
const textField = (key, title, value = '', type = 'text', optional = false) => ({ key, title, value, type, optional })
const choices = (key, title, options, value, multi = false) => {
  const picked = value === undefined ? (multi ? [] : (options[0] || {}).id || '') : value
  return { key, title, type: multi ? 'multi' : 'choice', value: picked, options: options.map(opt => ({
    id: opt.id, name: opt.name, checked: multi ? picked.includes(opt.id) : picked === opt.id
  })), index: Math.max(0, options.findIndex(o => o.id === picked)) }
}
const optionsFor = keys => keys.map(id => ({ id, name: labels[id] }))
const intake = () => textField('received', '本次线下实收（元）', '0', 'yuan')
const direction = choices('direction', '变动方式', [{ id: 'add', name: '增加' }, { id: 'subtract', name: '扣减' }])

function makeFields(type, item, state) {
  const { cfg } = state
  switch (type) {
    case 'adjustBalance': return [direction, textField('amount', '变动金额（元）', '', 'yuan'), textField('note', '变动原因'), intake()]
    case 'setMembership': return [choices('levelId', '新会员等级', cfg.levels, item.levelId || undefined),
      textField('expiresOn', '新到期日', '', 'date'), intake()]
    case 'grant': return [choices('courseId', '发放本店课程', cfg.courses), intake()]
    case 'adjustHolding': return [direction, textField('deltaHours', '变动课时（0.5 的倍数，可不填）', '', 'decimal', true),
      textField('expiresOn', '新到期日（可不填）', '', 'date', true), textField('note', '办理原因')]
    case 'revoke': return [textField('note', '收回原因')]
    case 'saveCourse': {
      const picked = item.coachIds || []
      const coaches = cfg.coaches.filter(coach => coach.enabled !== false || picked.includes(coach.id))
        .map(coach => ({id:coach.id, name:coach.enabled === false ? coach.name + '（已停用）' : coach.name}))
      return [textField('name', '课程名称', item.name), choices('coachIds', '适用教练', coaches, picked, true),
        textField('totalHours', '总课时（0.5 的倍数）', item.totalHours, 'decimal'), textField('validDays', '含发放日在内的有效天数', item.validDays, 'int')]
    }
    case 'saveDesk':
    case 'saveAdmin': {
      const fields = [textField('openid', '员工微信 OpenID', item.id, item.id ? 'readOnly' : 'text'), textField('name', '员工姓名', item.name)]
      if (type === 'saveAdmin') {
        fields.push(choices('role', '授权角色', optionsFor(['merchant', 'manager']), item.role))
        const stores = state.stores.map(s => ({id: s.id, name: s.enabled === false ? s.name + '（已停用）' : s.name}))
        const selected = stores.some(s => s.id === item.storeId) ? item.storeId : ''
        const storeField = choices('storeId', '所属门店', [{id: '', name: '请选择所属门店'}, ...stores], selected)
        fields.push({...storeField, hidden: item.role !== 'manager'})
      }
      return [...fields, textField('enabled', '启用此账号', item.enabled !== false, 'switch')]
    }
    case 'bindCoach': return [textField('number', '教练本人注册的会员编号', item.teachingNumber)]
    case 'saveCoach': return [textField('name', '姓名', item.name),
      textField('phone', '手机号', item.phone, 'phone')]
    case 'saveStore': return [textField('name', '门店名称', item.name), textField('address', '门店地址（必填）', item.address)]
    case 'saveLevel': return [textField('name', '等级名称', item.name), textField('advanceDays', '提前订场天数', item.advanceDays, 'int'),
      ...['booking', 'group', 'open'].map(key => textField(key + 'Discount', labels[key] + '实付百分比（90 为九折）', item[key + 'Discount'], 'int'))]
    case 'saveRules': return [textField('advanceDays', '普通用户提前订场天数', cfg.rules.advanceDays, 'int'),
      ...['booking', 'group', 'open', 'event'].map(key => textField(key, labels[key] + '最晚取消距开场（小时）', cfg.rules.cancelHours[key], 'decimal'))]
    default: throw new Error('没有该办理入口')
  }
}

function payloadFor(form) {
  const p = { ...form.context }
  for (const field of form.fields) {
    if (field.hidden) continue
    const v = field.value
    if (field.optional && (v === '' || v == null)) continue
    if (v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length)) throw new Error('请填写或选择' + field.title)
    if (field.type === 'yuan') {
      p[field.key] = cents(v)
    } else if (field.type === 'int' || field.type === 'decimal') {
      if (!/^\d+(\.\d+)?$/.test(String(v)) || (field.type === 'int' && !Number.isInteger(Number(v)))) throw new Error('请核对' + field.title)
      p[field.key] = Number(v)
    } else p[field.key] = typeof v === 'string' ? v.trim() : v
  }
  if (p.received !== undefined) p.method = 'offline'
  if (form.type === 'saveStore') {
    if (p.address.length > 200) throw new Error('门店地址不能超过 200 个字符')
    if (form.pointChanged) p.navigationPoint = form.navigationPoint
  }
  if (form.type === 'adjustBalance') { p.delta = (p.direction === 'add' ? 1 : -1) * p.amount; delete p.amount }
  if (form.type === 'adjustHolding' && p.deltaHours !== undefined) p.deltaHours *= p.direction === 'add' ? 1 : -1
  delete p.direction
  if (form.type === 'saveRules') {
    p.cancelHours = {}
    for (const key of ['booking', 'group', 'open', 'event']) { p.cancelHours[key] = p[key]; delete p[key] }
  }
  return p
}

const levelName = (cfg, id) => ((cfg.levels || []).find(x => x.id === id) || {}).name || '普通用户'
function describeChange(v, cfg) {
  if ('balance' in v) return '¥' + money(v.balance)
  if ('levelId' in v) return levelName(cfg, v.levelId) + (v.expiresOn ? ' 至 ' + v.expiresOn : '')
  if ('remainingHours' in v) return v.remainingHours + ' 课时' + (v.expiresOn ? ' 至 ' + v.expiresOn : '') + (v.revoked ? '（已收回）' : '')
  return v.name || ''
}
function showDetail(data, cfg) {
  const m = data.member
  return {
    member: { ...m, amount: money(m.balance), levelName: levelName(cfg, m.levelId), expired: !!m.expiresOn && m.expiresOn < today() },
    holdings: data.holdings, changes: data.changes.map(x => ({ ...x, title: labels[x.business] || x.business,
      detail: [describeChange(x.before || {}, cfg), describeChange(x.after || {}, cfg)].filter(Boolean).join(' → ') })),
    ledger: data.ledger.map(x => ({ ...x, title: labels[x.kind] || x.kind, methodName: methodName(x.method, x.kind) || '',
      balanceText: x.balanceAfter != null ? '余额 ¥' + money(x.balanceBefore) + ' → ¥' + money(x.balanceAfter) : '',
      amountText: money(x.amount), businessName: labels[x.business] || x.business }))
  }
}

Page({
  ...editor,
  data: { section: 'members', tab: 'members', pageTitle: tabTitles.members, query: '', members: [], storeId: '', cfg: null, detail: null, form: null, error: '',
    busy: false, loading: true, auditDay: '', auditFilters: [], auditFilterIndex: 0, logs: [] },
  onLoad(query = {}) {
    const tab = initialTab(query)
    if (tab === 'merchantAudit') this.setData({ auditDay: today() })
    this.legacyRules = query.tab === 'rules' && query.section !== 'merchant'
    this.setData({ tab, section: isMerchantTab(tab) ? 'merchant' : tab === 'members' ? 'members' : 'settings', pageTitle: tabTitles[tab] })
  },
  async onShow() {
    if (this.data.tab === 'merchantAudit') {
      this.logToken = (this.logToken || 0) + 1
      this.setData({ logs: [], moreLogs: false })
    }
    if (this.data.section === 'merchant' || this.data.tab === 'staff') {
      this.setData({ admin: false, merchant: false, stores: [], cfg: null, loading: true })
    }
    try {
      await api.open()
      if (!protectedPage()) return
      await this.refresh()
    } catch (e) {
      this.setData({ cfg: null, detail: null, form: null, loading: false, error: e.message || '加载失败，请重试' })
    }
  },
  retry() { return this.onShow() },
  async refresh() {
    const session = api.session()
    if (!session || !session.actor || !session.storeId) {
      this.setData({ loading: false, error: '请先返回工作台并选择门店' })
      return
    }
    const { actor, storeId, stores } = session
    const merchant = actor.role === 'merchant'
    const admin = ['merchant', 'manager'].includes(actor.role)
    const { tab, section, pageTitle } = this.data
    if ((section === 'settings' && !admin) || (section === 'merchant' && !merchant)) {
      this.setData({ admin: false, merchant: false, stores: [], cfg: null, form: null, detail: null, loading: false })
      const fallback = this.legacyRules ? '/pages/management/index?section=settings&tab=ruleView' : '/pages/courts/index'
      wx.redirectTo({ url: admin ? fallback : '/pages/management/index?section=members' })
      return
    }
    if (tab === 'courts') {
      wx.redirectTo({ url: '/pages/courts/index' })
      return
    }
    wx.setNavigationBarTitle({ title: pageTitle })
    if (storeId !== this.data.storeId || actor.id !== this.data.actorId || actor.role !== this.data.role) {
      this.memberToken = (this.memberToken || 0) + 1
      this.logToken = (this.logToken || 0) + 1
      this.setData({ detail: null, form: null, query: '', members: [], logs: [], cfg: null, moreLogs: false })
    }
    this.setData({ stores, storeId, actorId: actor.id, role: actor.role, admin, merchant, error: '', loading: true })
    if (tab === 'merchantAudit') {
      const previous = this.data.auditFilters[this.data.auditFilterIndex] || {}
      const auditFilters = [{name:'全部门店'}, {name:'商户管理操作', merchantOnly:true},
        ...stores.map(s => ({name:s.name, targetStoreId:s.id}))]
      const index = auditFilters.findIndex(f => f.targetStoreId === previous.targetStoreId && f.merchantOnly === previous.merchantOnly)
      this.setData({ auditFilters, auditFilterIndex: Math.max(0, index) })
      return this.loadLogs()
    }
    try {
      const cfg = await api.call('management.config', {merchantScope:section === 'merchant'})
      let staff = cfg.staff
      if (tab === 'staff') staff = staff.filter(s => s.storeId === storeId && s.role === 'desk')
      if (tab === 'people') staff = staff.filter(s => s.role === 'merchant' || (s.role === 'manager' && s.storeId === storeId))
      const prepared = { ...cfg, staff: staff.map(s => ({ ...s, roleName: labels[s.role] })) }
      this.setData({ cfg: prepared, showSample: tab === 'store' && !stores.some(s => s.showcase === true || s.id === 'demo-east') })
      await this.fetchTab()
    } catch (e) { this.setData({ error: e.message || '加载失败，请重试' }) }
    finally { this.setData({ loading: false }) }
  },
  async fetchTab() {
    if (this.data.tab === 'members') {
      const list = await api.call('management.members', { query: this.data.query })
      this.setData({ members: list.map(m => ({ ...m, amount: money(m.balance) })) })
      if (this.data.detail && !this.data.form) await this.loadMember(this.data.detail.member.id)
    }
  },
  async runView(work) {
    this.setData({ error: '' })
    try { await work() } catch (e) { this.setData({ error: e.message || '查询失败，请重试' }) }
  },
  changeQuery(e) { this.setData({ query: e.detail.value }) },
  search() { this.setData({ detail: null }); this.runView(() => this.fetchTab()) },
  async loadMember(id) {
    const token = this.memberToken = (this.memberToken || 0) + 1
    const result = await api.call('management.memberDetail', { memberId: id })
    if (this.data.tab !== 'members' || this.memberToken !== token) return
    this.setData({ detail: showDetail(result, this.data.cfg), form: null })
  },
  openMember(e) { this.runView(() => this.loadMember(e.currentTarget.dataset.id)) },
  closeMember() { this.memberToken = (this.memberToken || 0) + 1; this.setData({ detail: null, error: '' }) },
  removeTeaching(e) {
    const {storeId, actorId, cfg} = this.data
    const coach = cfg?.coaches.find(item => item.id === e.currentTarget.dataset.id)
    if (!coach || !this.inCoachStore(storeId, actorId)) return
    return guard(this, async () => {
      if (!await confirm('解除教学授权', '会员 ' + coach.teachingNumber + ' 将失去「' + coach.name + '」的本店教学权限。')) return
      if (!this.inCoachStore(storeId, actorId)) return
      await api.call('management.bindCoach', {id:coach.id, remove:true}, {storeId})
      await this.refresh()
    })
  },
  changeCoachStatus(e) {
    const {tab, admin, cfg, storeId, actorId} = this.data
    if (tab !== 'coaches' || !admin || !this.inCoachStore(storeId,actorId)) return
    const coach = cfg?.coaches.find(row => row.id === e.currentTarget.dataset.id)
    if (!coach) return
    return guard(this, async () => {
      const enable = coach.enabled === false
      if (!enable && !await confirm('停用教练', '停用「' + coach.name + '」后，本店将暂停给这位教练排新课，已排的私教和团课照常进行。')) return
      if (!this.inCoachStore(storeId,actorId)) return
      await api.call(enable ? 'management.enableCoach' : 'management.disableCoach', {id:coach.id}, {storeId})
      if (!this.inCoachStore(storeId,actorId)) return
      wx.showToast({title:enable ? '教练已启用' : '教练已停用',icon:'success'})
      await this.refresh()
    })
  },
  changeStoreStatus(e) {
    if (!this.data.merchant || this.data.tab !== 'store') return
    const store = this.data.stores.find(item => item.id === e.currentTarget.dataset.id)
    if (!store) return
    return guard(this, async () => {
      const enable = store.enabled === false
      if (!enable && !await confirm('停用门店', '确认停用「' + store.name + '」？将暂停新增订场、活动、报名、体验课，以及会员余额和等级调整、课程发放。已有订单仍可取消、退款和对账。')) return
      await api.call(enable ? 'management.enableStore' : 'management.disableStore', {}, {storeId: store.id})
      wx.showToast({title: enable ? '门店已启用' : '门店已停用', icon: 'success'})
      await this.onShow()
    })
  },
  importSample() {
    if (!this.data.merchant || this.data.tab !== 'store') return
    return guard(this, async () => {
      if (!await confirm('导入体验资料', '在当前云环境新增两家体验门店和一名体验会员，并在每家门店建立教练档案。')) return
      await api.call('system.sample')
      await api.open()
      api.selectStore('demo-east')
      await this.refresh()
      wx.showToast({title:'体验资料已就绪', icon:'success'})
    })
  },
  async openForm(e) {
    const { type, id, from } = e.currentTarget.dataset
    if (this.data.busy || !this.data.cfg) return
    if (type === 'saveDesk' && (this.data.tab !== 'staff' || !this.data.admin)) return
    if (type === 'saveAdmin' && (this.data.tab !== 'people' || !this.data.merchant)) return
    if (['saveCoach', 'bindCoach'].includes(type) && (this.data.tab !== 'coaches' || !this.data.admin)) return
    if (type === 'saveCourse' && (this.data.tab !== 'courses' || !this.data.admin)) return
    if (['saveStore', 'saveRules', 'saveLevel'].includes(type) && !(this.data.merchant && this.data.section === 'merchant')) return
    const source = from === 'stores' ? this.data.stores : from === 'holdings' ? this.data.detail.holdings : this.data.cfg[from]
    let item = (Array.isArray(source) && source.find(x => x.id === id)) || {}
    let presentation = type === 'saveStore' ? {navigationPoint:item.navigationPoint || null} : {}
    if (type === 'saveCoach') {
      const {storeId,actorId} = this.data
      this.setData({busy:true,error:''})
      try {
        item = await api.call('management.coachProfile', id ? {id} : {}, {storeId})
        if (!this.inCoachStore(storeId,actorId)) return
        presentation = {photo:item.photo,blocks:editableBlocks(item.blocks),version:item.version}
        this.coachFiles = new Map()
      } catch (err) {
        if (this.inCoachStore(storeId,actorId)) this.setData({error:err.message || '加载教练档案失败'})
        return
      } finally { this.setData({busy:false}) }
    }
    const member = this.data.detail && this.data.detail.member
    const context = {}
    if (['adjustBalance', 'setMembership', 'grant'].includes(type)) context.memberId = member.id
    if (['adjustHolding', 'revoke'].includes(type)) context.holdingId = id
    else if (id && type !== 'saveAdmin' && type !== 'saveDesk') context.id = id
    const subject = member ? member.name + ' · ' + member.number + (item.name ? ' · ' + item.name : '') : item.name || (type === 'saveAdmin' ? '' : this.data.cfg.store.name)
    const fields = makeFields(type, type === 'setMembership' ? member : item, this.data)
    const title = type === 'saveDesk' ? (id ? '编辑门店前台' : '添加门店前台') : labels[type]
    this.setData({ form: { type, title, subject, fields, context, ...presentation }, error: '' })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  onUnload() { this.unloaded = true },
  inCoachStore(storeId,actorId) {
    const {actor,storeId:currentStore} = api.session()
    return !this.unloaded && currentStore === storeId && !!actor && actor.id === actorId && ['merchant','manager'].includes(actor.role)
  },
  edit(fields) {
    if (this.data.form?.type === 'saveCoach' && !this.data.busy) this.setData({...fields,error:''})
  },
  async picture(e) {
    if (this.data.form?.type !== 'saveCoach' || this.data.busy) return
    const {storeId,actorId} = this.data
    const path = e.currentTarget.dataset.path
    this.setData({busy:true})
    try {
      const file = await pickImage()
      if (file && this.data.form?.type === 'saveCoach' && this.inCoachStore(storeId,actorId)) this.setData({[path]:file,error:''})
    } catch (err) {
      if (!cancelled(err) && this.inCoachStore(storeId,actorId)) this.setData({error:'无法选择图片，请重试'})
    } finally { this.setData({busy:false}) }
  },
  chooseStorePoint() {
    const form = this.data.form
    if (form?.type !== 'saveStore' || !this.data.merchant || this.data.busy) return
    this.setData({busy:true,error:''})
    wx.chooseLocation({
      ...(form.navigationPoint || {}),
      success: ({latitude,longitude,address}) => {
        if (this.unloaded || this.data.form !== form) return
        const changes = {'form.navigationPoint':{latitude,longitude},'form.pointChanged':true}
        const index = form.fields.findIndex(f => f.key === 'address')
        if (!form.fields[index].value.trim() && address) changes['form.fields['+index+'].value'] = address
        this.setData(changes)
      },
      fail: err => {
        if (!this.unloaded && this.data.form === form && !cancelled(err))
          this.setData({error:'无法打开地图选点，请检查微信的位置权限和小程序接口设置后重试'})
      },
      complete: () => { if (!this.unloaded) this.setData({busy:false}) }
    })
  },
  clearStorePoint() {
    if (this.data.form?.type === 'saveStore' && !this.data.busy) {
      this.setData({'form.navigationPoint':null,'form.pointChanged':true})
    }
  },
  closeForm() { if (!this.data.busy) this.setData({ form: null, error: '' }) },
  updateField(e) {
    const index = Number(e.currentTarget.dataset.index)
    const fields = this.data.form.fields.slice()
    const field = { ...fields[index] }
    let value = e.detail.value
    if (field.type === 'choice') { field.index = Number(value); value = field.options[field.index].id }
    if (field.type === 'multi') field.options = field.options.map(x => ({ ...x, checked: value.includes(x.id) }))
    if (this.data.form.type === 'saveStore' && field.key === 'address' && value.trim() !== field.value.trim()) {
      this.clearStorePoint()
    }
    field.value = value
    fields[index] = field
    if (this.data.form.type === 'saveAdmin' && field.key === 'role') {
      const storeIndex = fields.findIndex(f => f.key === 'storeId')
      fields[storeIndex] = {...fields[storeIndex], hidden: value !== 'manager'}
    }
    this.setData({ 'form.fields': fields })
  },
  async submitForm() {
    if (!this.data.form || this.data.busy) return
    const form = this.data.form
    this.setData({ busy: true, error: '' })
    try {
      const p = payloadFor(form)
      if (form.type === 'revoke') {
        const approved = await confirm('收回个人课程', '收回后不能再使用该份课程排课。确认收回？')
        if (!approved) return
      }
      if (form.type === 'bindCoach') {
        const {storeId, actorId} = this.data
        if (!await confirm('确认教学授权', '将「' + form.subject + '」的本店教学权限授予会员 ' + p.number + '？')) return
        if (!this.inCoachStore(storeId,actorId) || this.data.form?.context.id !== form.context.id) return
        await api.call('management.bindCoach', p, {storeId})
      } else if (form.type === 'saveCoach') {
        const {storeId,actorId} = this.data
        if (!this.inCoachStore(storeId,actorId)) return
        if (!form.photo) throw new Error('请选择照片')
        if (!form.blocks.length) throw new Error('请至少添加一段介绍')
        for (const block of form.blocks) {
          if (!block.value.trim()) throw new Error(block.type === 'image' ? '请为介绍中的图片段落选择图片' : '请填写介绍中的文字段落')
        }
        p.version = form.version
        p.photo = await uploadImage(form.photo,storeId,this.coachFiles)
        p.blocks = await uploadBlocks(form.blocks,storeId,this.coachFiles)
        if (!this.inCoachStore(storeId,actorId) || this.data.form?.type !== 'saveCoach') return
        await api.call('management.saveCoach',p,{storeId})
      } else if (form.type === 'saveAdmin' && p.role === 'manager') {
        await api.call('management.saveAdmin', p, {storeId: p.storeId})
      } else {
        await api.call('management.' + form.type, p)
      }
      this.setData({ form: null })
      wx.showToast({ title: '办理成功', icon: 'success' })
      if (['saveStore', 'saveAdmin', 'saveDesk'].includes(form.type)) await api.open()
      await this.refresh()
    } catch (e) { this.setData({ error: e.message || '办理失败，请重试' }) }
    finally { this.setData({ busy: false }) }
  },
  async loadLogs(more = false) {
    if (!this.data.merchant || (more && (this.data.loading || !this.data.moreLogs))) return
    const token = this.logToken = (this.logToken || 0) + 1
    const existing = more ? this.data.logs : []
    const afterId = existing.length ? existing[existing.length - 1].id : ''
    const {targetStoreId = '', merchantOnly = false} = this.data.auditFilters[this.data.auditFilterIndex]
    this.setData({ loading: true, error: '', logs: existing, moreLogs: more })
    try {
      const rows = await api.call('management.merchantAudit', { day: this.data.auditDay, afterId, targetStoreId, merchantOnly })
      if (this.logToken !== token) return
      this.setData({ moreLogs: rows.length === 50, logs: existing.concat(rows.map(row => {
        const action = (row.action || '').split('.').pop()
        const store = this.data.stores.find(x => x.id === row.storeId)
        return { ...row, timeText: new Date(row.createdAt + 8 * 3600000).toISOString().slice(11, 19),
          actionLabel: logLabels[row.action] || labels[action] || row.action,
          storeName: store?.name || row.storeId || (row.scope === 'merchant' ? '商户管理' : '') }
      })) })
    } catch (e) {
      if (this.logToken === token) this.setData({ error: e.message || '日志查询失败，请重试' })
    } finally {
      if (this.logToken === token) this.setData({ loading: false })
    }
  },
  moreLogs() { return this.loadLogs(true) },
  changeAuditDay(e) { this.setData({ auditDay: e.detail.value }); return this.loadLogs() },
  changeAuditFilter(e) { this.setData({ auditFilterIndex: Number(e.detail.value) }); return this.loadLogs() }
})
