const api = require('../../utils/api')
const ui = require('../../utils/ui')
const {themeData} = require('../../utils/customer-theme')

const sample = JSON.stringify({
  schemaVersion:1,
  name:'滨江雾蓝',
  base:'australian-open',
  tokens:{primary:'#215582', onPrimary:'#FFFFFF', accent:'#76B5D1'},
  home:{shortcutsStyle:'outline'}
}, null, 2)

const blank = {
  allowed:false, canImport:false, ready:false, busy:false, error:'', rows:[], selection:null, isDraft:false,
  activeId:'', activeName:'', activeRevision:0, storeName:'', code:'', editorOpen:false, showSample:false
}
const scopeOf = session => JSON.stringify([session.actor?.id, session.actor?.role, session.storeId])

Page({
  data:{...blank, loading:true, library:false, sample},
  onLoad(query = {}) {
    const library = query.mode === 'library'
    this.initialId = query.skinId || ''
    this.turn = 0
    this.setData({library})
    wx.setNavigationBarTitle({title:library ? '皮肤库' : '门店皮肤'})
  },
  async onShow() {
    if (this.data.busy && this.current(this.turn)) {
      this.refreshAfterWork = true
      return
    }
    this.refreshAfterWork = false
    const turn = ++this.turn
    this.setData({allowed:false, canImport:false, loading:true, error:''})
    try {
      const session = await api.open(() => turn === this.turn)
      if (turn !== this.turn) return
      const role = session.actor?.role
      const allowed = session.storeId && (role === 'merchant' || (!this.data.library && role === 'manager'))
      if (!allowed) {
        this.scope = ''
        this.setData({...blank, loading:false, error:this.data.library ? '仅商户管理员可管理皮肤库' : '门店皮肤仅限本店管理员和商户管理员使用'})
        return
      }
      const scope = scopeOf(session)
      if (scope !== this.scope) {
        this.scope = scope
        this.selected = null
        this.draft = null
        this.setData(blank)
      }
      this.storeId = session.storeId
      const store = session.stores.find(entry => entry.id === session.storeId)
      this.setData({allowed:true, canImport:role === 'merchant', busy:false, storeName:store?.name || ''})
      await this.load(turn)
    } catch (err) {
      if (turn === this.turn) this.setData({allowed:false, ready:false, loading:false, error:err.message || '连接失败，请重试'})
    }
  },
  onHide() { if (!this.data.busy) this.turn++ },
  onUnload() { this.turn++ },
  current(turn) { return turn === this.turn && this.scope === scopeOf(api.session()) },
  async finishWork(turn) {
    if (turn !== this.turn) return
    this.setData({busy:false})
    if (this.refreshAfterWork) {
      const {error} = this.data, scope = this.scope
      await this.onShow()
      if (error && this.current(turn + 1) && this.scope === scope && this.data.ready && !this.data.error) this.setData({error})
    }
  },
  async load(turn) {
    this.setData({loading:true, ready:false})
    try {
      const result = await api.retryRead(() => api.call('skin.list', {}, {storeId:this.storeId}), () => this.current(turn))
      if (!this.current(turn)) return
      this.skins = result.skins
      this.active = result.active
      const active = this.skins.find(skin => skin.id === this.active.skinId)
      const saved = this.skins.find(skin => skin.id === (this.initialId || this.selected?.id))
      this.initialId = ''
      this.setData({
        rows:this.skins.map(({id, name, revision, tokens}) => ({id, name, revision, primary:tokens.primary, accent:tokens.accent, soft:tokens.soft})),
        activeId:this.active.skinId, activeName:active?.name || '', activeRevision:active?.revision || 0, ready:true, loading:false
      })
      this.select(this.data.isDraft && this.draft ? this.draft : saved || active || this.skins[0])
    } catch (err) {
      if (this.current(turn)) this.setData({ready:false, loading:false, error:err.message || '皮肤库读取失败，请重试'})
    }
  },
  select(skin) {
    this.selected = skin || null
    this.setData({selection:skin ? {id:skin.id || '', name:skin.name, revision:skin.revision, style:themeData(skin).themeStyle} : null,
      isDraft:!!skin && skin === this.draft})
  },
  choose(e) {
    if (!this.data.ready || this.data.busy) return
    const skin = this.skins.find(item => item.id === e.currentTarget.dataset.id)
    if (skin) { this.select(skin); this.revealPreview() }
  },
  revealPreview() {
    if (wx.getWindowInfo?.().windowWidth < 760) wx.nextTick(() => wx.pageScrollTo({selector:'.selection-panel', duration:180}))
  },
  toggleEditor() { if (this.canEdit()) this.setData({editorOpen:!this.data.editorOpen}) },
  toggleSample() { this.setData({showSample:!this.data.showSample}) },
  copySample() { wx.setClipboardData({data:sample}) },
  editCode(e) {
    if (!this.canEdit()) return
    if (this.data.isDraft) this.select(this.skins.find(skin => skin.id === this.active.skinId) || this.skins[0])
    this.draft = null
    this.setData({code:e.detail.value, error:''})
  },
  async validateCode() {
    if (!this.canEdit() || !this.data.code.trim()) return
    const turn = this.turn
    this.setData({busy:true, error:''})
    try {
      const {skin} = await api.call('skin.preview', {code:this.data.code}, {storeId:this.storeId})
      if (!this.current(turn)) return
      this.draft = skin
      this.select(skin)
      this.revealPreview()
    } catch (err) {
      if (this.current(turn)) this.setData({error:err.message || '皮肤代码校验失败'})
    } finally { await this.finishWork(turn) }
  },
  canEdit() {
    return this.data.canImport && this.data.allowed && this.data.ready && !this.data.busy && this.current(this.turn)
  },
  async importSkin() {
    if (!this.canEdit() || !this.data.isDraft || !this.draft) return
    const turn = this.turn
    this.setData({busy:true, error:''})
    try {
      const {skin} = await api.call('skin.import', {code:this.data.code}, {storeId:this.storeId})
      if (!this.current(turn)) return
      this.draft = null
      this.select(skin)
      this.setData({editorOpen:false, code:'', showSample:false})
      ui.ok('已导入皮肤库')
      await this.load(turn)
      if (!this.data.library && this.data.ready && this.current(turn)) this.revealPreview()
    } catch (err) {
      if (this.current(turn)) this.setData({error:err.message || '导入失败，请重试'})
    } finally { await this.finishWork(turn) }
  },
  previewHome() {
    if (!this.data.allowed || !this.data.ready || this.data.busy || !this.selected || !this.current(this.turn)) return
    const skin = this.selected, turn = this.turn
    wx.navigateTo({
      url:'/pages/customer-home/index?preview=1&storeId=' + encodeURIComponent(this.storeId),
      success:res => { if (this.current(turn)) res.eventChannel.emit('skinPreview', {skin}) },
      fail:() => { if (this.current(turn)) this.setData({error:'首页预览打开失败，请重试'}) }
    })
  },
  openStore() {
    if (!this.data.library || !this.canEdit() || !this.selected || this.data.isDraft) return
    wx.navigateTo({url:'/pages/skins/index?mode=store&skinId=' + encodeURIComponent(this.selected.id),
      fail:() => this.setData({error:'门店皮肤打开失败，请重试'})})
  },
  async applySkin() {
    if (this.data.library || !this.data.allowed || !this.data.ready || this.data.busy || this.data.isDraft || !this.selected ||
      this.selected.id === this.active.skinId || !this.current(this.turn)) return
    const turn = this.turn
    const skin = this.selected
    this.setData({busy:true, error:''})
    try {
      const confirmed = await ui.confirm('应用门店皮肤', '将「' + this.data.storeName + '」的顾客前台切换为「' + skin.name + '」版本 ' + skin.revision + '？')
      if (!confirmed || !this.current(turn)) return
      const active = await api.call('skin.apply', {skinId:skin.id, version:this.active.version}, {storeId:this.storeId})
      if (!this.current(turn)) return
      this.active = active
      this.setData({activeId:active.skinId, activeName:skin.name, activeRevision:skin.revision})
      ui.ok('本店皮肤已更新')
    } catch (err) {
      if (!this.current(turn)) return
      await this.load(turn)
      if (this.current(turn)) this.setData({error:err.message || '应用失败，请核对门店皮肤后重试'})
    } finally { await this.finishWork(turn) }
  }
})
