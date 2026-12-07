const api = require('../../utils/api')
const {business,money,dateTime} = require('../../utils/ui')
const {preview,saveImage} = require('../../utils/customer-media')
const {envId,serviceProvider} = require('../../config')
const {themeData,initialTheme,acceptTheme,applyNavigation} = require('../../utils/customer-theme')

const storeKey = 'tennis.customerStore'
const homeKey = 'tennis.customerHome.v1.' + envId
const homeLifetime = 24 * 60 * 60 * 1000
const quick = ['booking','group','open','event'].map(id => ({id,name:business[id]}))

function stored(key) {
  try { return wx.getStorageSync(key) } catch (_) { return null }
}

function cachedHome(storeId) {
  if (!storeId) return null
  const entry = stored(homeKey)
  const home = entry?.home
  const age = Date.now() - entry?.savedAt
  if (!(age >= 0 && age < homeLifetime) || home?.store?.id !== storeId ||
      !Array.isArray(home.stores) || !home.stores.some(s => s?.id === storeId) ||
      !home.content?.guide || !['banners','upcoming','coaches','articles'].every(key => Array.isArray(home.content[key]))) return null
  const {store,stores,content,merchantName} = home
  return {store,stores,content,merchantName}
}

// Spots and activity-linked banners depend on the current enrolment window.
function offlineContent(content) {
  return {...content,upcoming:[],banners:content.banners.filter(b => b.target !== 'activity')}
}

function rememberHome(home) {
  try {
    if (home.store) wx.setStorageSync(storeKey,home.store.id)
    else if (!home.stores.length) wx.removeStorageSync(storeKey)
    if (home.store && home.content) {
      wx.setStorageSync(homeKey,{savedAt:Date.now(),home:{...home,content:offlineContent(home.content)}})
    } else wx.removeStorageSync(homeKey)
  } catch (_) { /* Storage is optional for a live homepage. */ }
}

function readHomeData(action, payload, isCurrent) {
  return api.retryRead(() => api.call(action, payload, {storeId:''}), isCurrent)
}

// Measure the mounted layout: skins can put any section first, and the desktop
// viewport can include photos that are below the fold on a phone.
function measure(page, screen) {
  if (page.pendingScreen !== screen || !screen.layoutReady) return
  const measurement = ++screen.measurement
  screen.visible = null
  const window = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
  const query = wx.createSelectorQuery()
  query.selectAll('.home-media').fields({rect:true,dataset:true})
  query.select('.coach-strip').boundingClientRect()
  query.select('.home-header').boundingClientRect()
  query.select('.home-nav').boundingClientRect()
  query.exec(([nodes,strip,header,nav]) => {
    if (page.pendingScreen !== screen || measurement !== screen.measurement) return
    const top = Math.max(0,header?.bottom || 0)
    const bottom = Math.min(window.windowHeight,nav?.top ?? window.windowHeight)
    screen.visible = (nodes || []).filter(node => {
      const clip = node.dataset.asset.startsWith('coach') && strip
      return node.bottom > top && node.top < bottom &&
        node.right > Math.max(0,clip?.left || 0) && node.left < Math.min(window.windowWidth,clip?.right ?? window.windowWidth)
    }).map(node => node.dataset.asset)
    finish(page,screen)
  })
}

function finish(page, screen, timedOut = false) {
  if (page.pendingScreen !== screen || !screen.visible) return
  const missing = screen.visible.filter(key => !screen.settled.has(key))
  if (missing.length && !timedOut) return
  clearTimeout(screen.timer)
  const failedMedia = {...page.data.failedMedia}
  for (const key of missing) failedMedia[key] = true
  page.pendingScreen = null
  page.setHomeView({failedMedia,opening:false},screen.resolve)
}

Page({
  setHomeView(patch, rendered) {
    const {skin = this.data.skin, opening = this.data.opening, openingBackground = this.data.openingBackground} = patch
    applyNavigation(skin,opening ? openingBackground : undefined)
    this.setData(patch,rendered)
  },
  cancelScreen() {
    const screen = this.pendingScreen
    if (!screen) return
    this.pendingScreen = null
    clearTimeout(screen.timer)
    screen.resolve()
  },
  measureScreen() {
    if (this.pendingScreen) measure(this,this.pendingScreen)
  },
  mediaSettled(event) {
    const {asset,round} = event.currentTarget.dataset
    if (Number(round) !== this.data.mediaRound) return
    if (event.type === 'error' && !this.data.failedMedia[asset]) {
      this.setData({failedMedia:{...this.data.failedMedia,[asset]:true}})
    }
    const screen = this.pendingScreen
    if (screen) {
      screen.settled.add(asset)
      finish(this,screen)
    }
  },
  async presentHome(patch, section = '') {
    this.cancelScreen()
    const version = this.version
    const sameScreen = !this.data.opening && !section && !Object.keys(this.data.failedMedia).length &&
      patch.store?.id === this.data.store?.id && JSON.stringify(patch.content) === JSON.stringify(this.data.content) &&
      (!patch.skin || JSON.stringify(patch.skin) === JSON.stringify(this.data.skin))
    if (!patch.content || sameScreen || (this.data.isPreview && !this.data.previewReady && !patch.previewReady)) {
      await this.staffAccess
      if (version === this.version) this.setHomeView({...patch,opening:false})
      return
    }
    const mediaRound = this.data.mediaRound + 1
    return new Promise(resolve => {
      const screen = {resolve,settled:new Set(),visible:null,measurement:0}
      this.pendingScreen = screen
      this.setHomeView({...patch,opening:true,mediaRound,failedMedia:{}},async () => {
        // Let the image components load while the footer's access check is in flight.
        await this.staffAccess
        if (this.pendingScreen !== screen) return
        const layoutReady = () => {
          if (this.pendingScreen !== screen) return
          screen.layoutReady = true
          // A stalled image gets a fixed-size fallback in the same reveal.
          screen.timer = setTimeout(() => {
            if (this.pendingScreen !== screen) return
            if (screen.visible) return finish(this,screen,true)
            this.pendingScreen = null
            this.setHomeView({opening:false,store:null,content:null,error:'首页显示失败，请重试'},resolve)
          },8000)
          measure(this,screen)
        }
        if (section) wx.pageScrollTo({selector:'#venue-'+section,duration:0,complete:layoutReady})
        else layoutReady()
      })
    })
  },
  holdOpening() {},
  data:{...themeData(),stores:[],store:null,content:null,quick,provider:serviceProvider,merchantName:'',loading:true,error:'',
    opening:true,mediaRound:0,failedMedia:{},statusBarHeight:0,toolbarHeight:44,menuInset:100,canOpenOps:null,isPreview:false,previewReady:false},
  onLoad(options = {}) {
    this.firstStore = options.storeId || ''
    this.requestedSection = ['guide','contact'].includes(options.section) ? options.section : ''
    this.version = 0
    this.accessVersion = 0
    if (options.preview === '1') {
      this.setData({isPreview:true,merchantName:api.session().merchantName || ''})
      this.previewStore = this.firstStore
      this.previewChannel = this.getOpenerEventChannel?.()
      this.receivePreview = ({skin} = {}) => {
        if (!skin) return
        const view = themeData(skin)
        if (this.data.content && !this.data.loading) {
          this.presentHome({...view,previewReady:true,store:this.data.store,content:this.data.content})
        } else this.setHomeView({...view,previewReady:true})
      }
      this.previewChannel?.on?.('skinPreview',this.receivePreview)
    } else {
      const theme = initialTheme(this.firstStore || stored(storeKey))
      const merchantName = stored(homeKey)?.home?.merchantName
      this.setHomeView({...theme,merchantName:typeof merchantName === 'string' ? merchantName : ''})
    }
    this.fitHeader()
  },
  onResize() { this.fitHeader(); this.measureScreen() },
  fitHeader() {
    const window = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync?.()
    if (!window) return
    const statusBarHeight = window.statusBarHeight || 0
    const menu = wx.getMenuButtonBoundingClientRect?.()
    const hasMenu = menu && menu.height > 0 && menu.top >= statusBarHeight && menu.left > 0 && menu.left < window.windowWidth
    // Match the native capsule's vertical center and keep its entire touch area free.
    const toolbarHeight = hasMenu ? Math.max(44,menu.height + 2*(menu.top-statusBarHeight)) : 44
    const menuInset = hasMenu ? window.windowWidth - menu.left + 8 : (window.windowWidth < 760 ? 100 : 16)
    this.setData({statusBarHeight,toolbarHeight,menuInset})
  },
  onShow() {
    if (this.data.isPreview) return this.load(this.previewStore)
    const preferred = this.firstStore || stored(storeKey)
    this.firstStore = ''
    this.staffAccess = this.refreshStaffAccess()
    return this.load(preferred)
  },
  onHide() {
    this.version++
    this.accessVersion++
    this.cancelScreen()
    this.setData({canOpenOps:null})
  },
  onUnload() {
    this.version++
    this.accessVersion++
    this.cancelScreen()
    this.previewChannel?.off?.('skinPreview',this.receivePreview)
  },
  closePreview() { if (this.data.isPreview) wx.navigateBack() },
  async refreshStaffAccess() {
    const version = ++this.accessVersion
    this.setData({canOpenOps:null})
    const session = await readHomeData('session.open', {}, () => version === this.accessVersion).catch(() => null)
    if (version === this.accessVersion) {
      const patch = {canOpenOps:!!session?.actor}
      if (!this.data.merchantName && session?.merchantName) patch.merchantName = session.merchantName
      await new Promise(resolve => this.setData(patch,resolve))
    }
  },
  async onPullDownRefresh() {
    try { await this.onShow() } finally { wx.stopPullDownRefresh() }
  },
  async load(preferredStoreId) {
    const version = ++this.version
    this.cancelScreen()
    this.requestedStore = preferredStoreId || ''
    const keepHome = !this.data.opening && !this.data.isPreview && this.data.store?.id === this.requestedStore && this.data.content
    if (keepHome) {
      this.setHomeView({loading:true,error:''})
    } else {
      const theme = this.data.isPreview ? null : initialTheme(this.requestedStore)
      this.setHomeView({...theme,store:null,content:null,stores:[],opening:true,loading:true,error:''})
    }
    try {
      const result = await readHomeData('customer.home', {preferredStoreId:this.requestedStore}, () => version === this.version)
      if (version !== this.version) return
      const {stores,store,content,merchantName} = result
      let view
      if (this.data.isPreview) {
        if (!this.previewStore || this.previewStore !== store?.id) throw new Error('预览门店已停用或不存在')
      } else {
        view = store && result.theme ? acceptTheme(store.id,result.theme) : initialTheme(store?.id || '')
      }
      if (content) {
        if (content.contact) {
          const accounts = (content.contact.wechat || '').split(/[/／]/).map(account => account.trim()).filter(Boolean)
          if (content.contact.qr || content.contact.phone || accounts.length) content.contact.accounts = [...new Set(accounts)]
          else content.contact = null
        }
        content.banners = content.banners.map((banner,index) => ({...banner,key:index}))
        content.upcoming = content.upcoming.map((a,i,all) => ({
          ...a,kindName:business[a.kind],price:money(a.fee).replace(/\.00$/,''),
          dateLabel:a.date.slice(5).replace('-','/'),startsDay:!i || a.date !== all[i-1].date
        }))
        content.coaches = content.coaches.map(c => ({...c,initial:c.name.slice(0,1)}))
        content.articles = content.articles.map(a => ({...a,day:dateTime(a.createdAt).slice(0,10)}))
      }
      wx.setNavigationBarTitle({title:store ? store.name : merchantName || '场馆首页'})
      if (merchantName && merchantName !== this.data.merchantName) this.setData({merchantName})
      const home = {stores,store,content}
      if (!this.data.isPreview) rememberHome({...home,merchantName:this.data.merchantName})
      const section = this.requestedSection
      if (store) this.requestedSection = ''
      await this.presentHome({...view,...home,loading:false},store && (section === 'guide' || content?.contact) ? section : '')
    } catch (error) {
      if (version !== this.version) return
      if (error.definitive) {
        if (!this.data.isPreview && cachedHome(this.requestedStore)) {
          try { wx.removeStorageSync(homeKey) } catch (_) {}
        }
        this.setHomeView({store:null,content:null,stores:[],opening:false,loading:false,error:error.message})
      } else {
        const offline = this.data.content ? {store:this.data.store,content:offlineContent(this.data.content)} :
          !this.data.isPreview && cachedHome(this.requestedStore)
        await this.presentHome({store:null,content:null,...offline,loading:false,error:error.message})
      }
    }
  },
  retry() { return this.load(this.requestedStore) },
  select(e) {
    if (this.data.isPreview) return
    const {id} = e.currentTarget.dataset
    if (this.data.stores.some(s => s.id === id)) return this.load(id)
  },
  switchStore() {
    if (this.data.isPreview) return
    // Keep all enabled choices available even when the merchant has more than six stores.
    this.version++
    this.cancelScreen()
    const neutral = initialTheme('')
    this.setHomeView({...neutral,store:null,content:null,opening:false,loading:false,error:''})
    wx.setNavigationBarTitle({title:this.data.merchantName || '场馆首页'})
    wx.pageScrollTo({scrollTop:0,duration:0})
  },
  profile() {
    if (this.data.isPreview) return
    return this.selectComponent('#registration-prompt').enterMemberPage('/pages/customer-profile/index')
  },
  book(e) {
    if (this.data.isPreview) return
    const {store} = this.data
    if (!store) return
    const {id} = e.currentTarget.dataset
    const query = '?storeId='+encodeURIComponent(store.id)
    if (id === 'booking') wx.navigateTo({url:'/pages/customer-booking/index'+query})
    else wx.navigateTo({url:'/pages/customer-activities/index'+query+(id ? '&type='+encodeURIComponent(id) : '')})
  },
  open(e) {
    if (this.data.isPreview) return
    const {kind,id} = e.currentTarget.dataset
    if (kind === 'none' || !this.data.store) return
    const query = '?storeId='+encodeURIComponent(this.data.store.id)
    if (kind === 'activity') wx.navigateTo({url:'/pages/customer-activities/index'+query+'&activityId='+encodeURIComponent(id)})
    else wx.navigateTo({url:'/pages/customer-content/index'+query+'&kind='+encodeURIComponent(kind)+'&id='+encodeURIComponent(id || '')})
  },
  copyContactWechat(e) {
    if (this.data.isPreview) return
    const account = e.currentTarget.dataset.account
    if (this.data.content?.contact?.accounts?.includes(account)) wx.setClipboardData({data:account})
  },
  callCustomerService() {
    if (this.data.isPreview) return
    const phoneNumber = this.data.content?.contact?.phone
    if (phoneNumber) wx.makePhoneCall({phoneNumber})
  },
  previewContactQr() { if (!this.data.isPreview) return preview(this.data.content?.contact?.qr) },
  saveContactQr() { if (!this.data.isPreview) return saveImage(this.data.content?.contact?.qr) },
  navigateToStore() {
    if (this.data.isPreview) return
    const store = this.data.store
    if (!store?.navigationPoint || !store.address) return
    wx.openLocation({
      ...store.navigationPoint, name:store.name, address:store.address,
      fail(err) {
        if (!/cancel/i.test(err.errMsg || '')) wx.showToast({title:'地图未能打开，请重试',icon:'none'})
      }
    })
  },
  phone() {
    if (this.data.isPreview) return
    const phoneNumber = this.data.content?.guide.phone
    if (phoneNumber) wx.makePhoneCall({phoneNumber})
  }
})
