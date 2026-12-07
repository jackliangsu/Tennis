const api = require('../../utils/api')
const ui = require('../../utils/ui')

const {editor, editableBlocks, pickImage, cancelled, uploadImage, uploadBlocks} = require('../../utils/content-editor')

const tabs = [
  {id:'banners',name:'KV 轮播'}, {id:'articles',name:'场馆动态'},
  {id:'guide',name:'到店指南'}, {id:'contact',name:'客服微信'}
]
const targets = [{id:'none',name:'无跳转'},{id:'activity',name:'活动场次'},{id:'article',name:'场馆动态'}]
const guideFields = [
  {key:'hours',label:'营业时间'}, {key:'phone',label:'电话'}, {key:'facilities',label:'配套设施'}
]
const emptyState = {ready:false,dirty:false,form:{},records:[],activities:[],bookable:[],articles:[],
  address:'',navigationPoint:null,articleId:'',articleOpen:false,pendingRemoval:false,version:0,error:'',conflict:false}
const clone = value => JSON.parse(JSON.stringify(value))
async function uploadImages(section, form, storeId, cache) {
  const upload = path => uploadImage(path,storeId,cache)
  if (section === 'banners') for (const row of form.rows) row.image = await upload(row.image)
  if (section === 'articles') {
    form.cover = await upload(form.cover)
    form.blocks = await uploadBlocks(form.blocks,storeId,cache)
  }
  if (section === 'contact') form.qr = await upload(form.qr)
}

Page({
  ...editor,
  data:{...emptyState,tabs,targets,guideFields,section:'banners',allowed:false,busy:false,loading:true},
  onLoad() { this.files = new Map() },
  async onShow() {
    const visit = this.visit = (this.visit || 0)+1
    this.setData({allowed:false})
    try {
      const session = await api.open()
      if (visit !== this.visit) return
      if (!session.storeId || !['merchant','manager'].includes(session.actor?.role)) {
        this.invalidate()
        this.setData({...emptyState,allowed:false,busy:false,loading:false,error:'首页运营仅限商户管理员和门店管理员使用'})
        return
      }
      const scope = JSON.stringify([session.actor.id,session.actor.role,session.storeId])
      if (scope !== this.scope) {
        this.invalidate()
        this.scope = scope
        this.storeId = session.storeId
        this.setData({...emptyState,allowed:true,busy:false,section:'banners'})
        await this.load()
      } else {
        this.setData({allowed:true})
        if (!this.data.dirty && !this.data.busy && !this.data.articleOpen) await this.load()
      }
    } catch (err) {
      if (visit === this.visit) this.setData({allowed:false,loading:false,error:err.message || '连接失败，请重试'})
    }
  },
  invalidate() {
    this.turn = (this.turn || 0)+1
    this.scope = ''
    this.storeId = ''
    this.files = new Map()
  },
  onUnload() { this.visit++; this.invalidate() },
  current(turn) { return this.turn === turn && api.session().storeId === this.storeId },
  async load() {
    const turn = this.turn = (this.turn || 0)+1
    const section = this.data.section
    this.setData({loading:true,error:'',ready:false})
    try {
      const r = await api.call('home.read',{section},{storeId:this.storeId})
      if (!this.current(turn)) return
      let form = r.value
      if (section === 'banners') form = {rows:r.value}
      if (section === 'guide') {
        form = {}
        for (const {key} of guideFields) form[key] = r.value[key] || ''
      }
      if (section === 'articles') form = {}
      const activities = r.activities || []
      const articles = r.articles || []
      if (section === 'banners') {
        for (const row of form.rows) {
          row.uiKey = api.id()
          const options = row.target === 'activity' ? activities.filter(a=>a.bookable) : articles
          row.typeIndex = targets.findIndex(t=>t.id===row.target)
          row.choiceIndex = options.findIndex(t=>t.id===row.targetId)+1
          const target = options.find(a=>a.id===row.targetId)
          if (target) row.targetName = target.name
          row.invalid = row.target !== 'none' && !target
        }
      }
      this.files = new Map()
      this.setData({...emptyState,ready:true,form,records:section === 'articles' ? r.value : [],
        activities:[{id:'',name:'无关联'},...activities],bookable:[{id:'',name:'请选择场次'},...activities.filter(a=>a.bookable)],
        articles:[{id:'',name:'请选择文章'},...articles],
        address:r.address || '',navigationPoint:r.navigationPoint || null,version:r.version})
    } catch (err) { if (this.current(turn)) this.setData({error:err.message}) }
    finally { if (this.current(turn)) this.setData({loading:false}) }
  },
  retry() { return this.data.allowed ? this.load() : this.onShow() },
  async changeTab(e) {
    const section = e.currentTarget.dataset.id
    if (section === this.data.section || this.data.busy) return
    if (this.data.dirty && !await ui.confirm('离开当前模块','放弃本次尚未保存的修改？')) return
    this.setData({...emptyState,section})
    await this.load()
  },
  async reload() {
    if (this.data.busy || !await ui.confirm('重新载入','放弃当前输入，载入最近一次保存的内容？')) return
    await this.load()
  },
  edit(fields) {
    if (!this.data.allowed || !this.data.ready || this.data.busy) return
    this.setData({...fields,dirty:true,error:this.data.conflict ? this.data.error : ''})
  },
  changeAddress(e) {
    const address = e.detail.value
    if (address.trim() !== this.data.address.trim()) this.edit({address,navigationPoint:null})
    else this.edit({address})
  },
  clearStorePoint() { this.edit({navigationPoint:null}) },
  async chooseStorePoint() {
    if (this.data.section !== 'guide' || !this.data.allowed || !this.data.ready || this.data.busy) return
    const turn = this.turn
    this.setData({busy:true})
    try {
      const {latitude,longitude,address} = await new Promise((resolve,reject) => {
        wx.chooseLocation({...this.data.navigationPoint,success:resolve,fail:reject})
      })
      if (this.current(turn)) this.setData({navigationPoint:{latitude,longitude},
        address:this.data.address.trim() ? this.data.address : address || '',dirty:true,
        error:this.data.conflict ? this.data.error : ''})
    } catch (err) {
      if (this.current(turn) && !cancelled(err)) this.setData({error:'无法打开地图选点，请检查微信的位置权限和小程序接口设置后重试'})
    } finally { if (this.current(turn)) this.setData({busy:false}) }
  },
  addBanner() {
    this.edit({'form.rows':[...this.data.form.rows,{uiKey:api.id(),image:'',description:'',target:'none',targetId:'',targetName:''}]})
  },
  selectTarget(e) {
    const i = e.currentTarget.dataset.i
    const target = targets[Number(e.detail.value)]
    const row = this.data.form.rows[i]
    if (row.target !== target.id) this.edit({['form.rows['+i+']']:{...row,target:target.id,typeIndex:Number(e.detail.value),choiceIndex:0,targetId:'',targetName:'',invalid:false}})
  },
  selectLink(e) {
    const {i} = e.currentTarget.dataset
    if (this.data.section === 'articles') {
      const opt = this.data.activities[Number(e.detail.value)]
      if (opt) this.edit({'form.activityId':opt.id,'form.activityLabel':opt.name,'form.activityIndex':Number(e.detail.value)})
      return
    }
    const row = this.data.form.rows[i]
    const opt = (row.target === 'activity' ? this.data.bookable : this.data.articles)[Number(e.detail.value)]
    if (opt) this.edit({['form.rows['+i+']']:{...row,choiceIndex:Number(e.detail.value),targetId:opt.id,targetName:opt.id ? opt.name : '',invalid:false}})
  },
  async picture(e) {
    if (this.data.busy || !this.data.ready) return
    const turn = this.turn
    const path = e.currentTarget.dataset.path
    this.setData({busy:true})
    try {
      const image = await pickImage({originalOnly:path === 'form.qr'})
      if (image && this.current(turn)) {
        this.setData({[path]:image,dirty:true,error:this.data.conflict ? this.data.error : ''})
      }
    } catch (err) {
      if (this.current(turn) && !cancelled(err)) this.setData({error:'无法选择图片，请重试'})
    } finally { if (this.current(turn)) this.setData({busy:false}) }
  },
  async openArticle(e) {
    if (this.data.busy) return
    const id = e.currentTarget.dataset.id || ''
    const turn = this.turn
    this.setData({busy:true,error:''})
    try {
      const r = id ? await api.call('home.article',{id},{storeId:this.storeId}) :
        {version:0,value:{title:'',category:'',cover:'',blocks:[{type:'text',value:''}],activityId:''}}
      r.value.blocks = editableBlocks(r.value.blocks)
      r.value.activityIndex = Math.max(0,this.data.activities.findIndex(a => a.id === r.value.activityId))
      if (this.current(turn)) this.setData({form:r.value,articleOpen:true,pendingRemoval:false,articleId:id,version:r.version,dirty:false,conflict:false})
    } catch (err) { if (this.current(turn)) this.setData({error:err.message}) }
    finally { if (this.current(turn)) this.setData({busy:false}) }
  },
  async closeArticle() {
    if (this.data.busy || (this.data.dirty && !await ui.confirm('返回文章列表','放弃本次尚未保存的修改？'))) return
    await this.load()
  },
  save() { return this.persist(this.data.pendingRemoval) },
  removeArticle() {
    if (this.data.articleId) this.edit({pendingRemoval:!this.data.pendingRemoval})
  },
  async persist(remove) {
    if (!this.data.allowed || !this.data.ready || this.data.busy || this.data.conflict) return
    const {section,version,articleId} = this.data
    const turn = this.turn, storeId = this.storeId
    this.setData({busy:true,error:''})
    try {
      const form = clone(this.data.form)
      if (section === 'banners') for (const row of form.rows) {
        if (!row.image) throw new Error('请添加轮播图片')
        if (row.target !== 'none' && (!row.targetId || row.invalid)) throw new Error(row.target === 'article' ? '请选择文章' : '请选择场次')
      }
      if (!remove) await uploadImages(section,form,storeId,this.files)
      if (!this.current(turn)) return
      const payload = {section,version}
      if (section === 'guide') {
        payload.address = this.data.address.trim()
        if (!payload.address) throw new Error('请填写门店地址')
        payload.navigationPoint = this.data.navigationPoint
      }
      if (!remove) payload.value = form.rows || form
      if (section === 'articles') Object.assign(payload,{id:articleId,remove})
      await api.call('home.save',payload,{storeId})
      if (!this.current(turn)) return
      this.setData({dirty:false,busy:false,articleOpen:false})
      ui.ok(remove ? '文章已移除' : '已保存')
      await this.load()
    } catch (err) {
      if (this.current(turn)) this.setData({error:err.message || '保存失败，请重试',conflict:/重新载入|其他管理员更新/.test(err.message || '')})
    } finally { if (this.current(turn)) this.setData({busy:false}) }
  }
})
