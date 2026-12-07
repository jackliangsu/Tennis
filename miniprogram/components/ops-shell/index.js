const api = require('../../utils/api')
const {groupsForRole} = require('../../utils/navigation')
const roleNames = {merchant:'商户管理员', manager:'门店管理员', desk:'门店前台'}

Component({
  properties: {
    fitWindow: {type:Boolean, value:false},
    active: {type:String, value:'daily'},
    current: {type:String, value:'dashboard'}
  },
  data: {
    merchantName:'', groups:[], merchantGroup:null, merchantView:false, items:[], stores:[], storeIndex:0, storeName:'', canSwitchStore:false, roleName:''
  },
  observers: {
    active() { this.syncSession() }
  },
  lifetimes: {
    attached() {
      this.unsubscribe = api.onSessionChange(() => this.syncSession())
      this.syncSession()
    },
    detached() {
      if (this.unsubscribe) this.unsubscribe()
    }
  },
  methods: {
    syncSession() {
      const {actor, stores, storeId, merchantName} = api.session()
      const groups = groupsForRole(actor && actor.role)
      const section = groups.find(group => group.id === this.data.active)
      const merchantGroup = groups.find(group => group.id === 'merchant')
      const index = stores.findIndex(store => store.id === storeId)
      const options = stores.map(store => ({id:store.id, name:store.enabled === false ? store.name + '（已停用）' : store.name}))
      this.setData({
        merchantName:merchantName || '',
        groups:groups.filter(group => group.id !== 'merchant'), merchantGroup:merchantGroup || null,
        merchantView:!!merchantGroup && section === merchantGroup,
        items:section ? section.items : [], stores:options, storeIndex:Math.max(0, index),
        storeName:index < 0 ? '' : options[index].name,
        canSwitchStore:!!actor && actor.role === 'merchant' && stores.length > 1,
        roleName:actor ? roleNames[actor.role] : ''
      })
    },
    canNavigate() {
      if (this.navigating) return false
      const pages = getCurrentPages()
      const page = pages[pages.length - 1]
      if (page && (page.data.busy || page.data.working)) {
        wx.showToast({title:'正在办理，请稍候', icon:'none'})
        return false
      }
      return true
    },
    relaunch(url, onFail) {
      this.navigating = true
      wx.reLaunch({url, fail:() => {
        if (onFail) onFail()
        wx.showToast({title:'页面打开失败，请重试', icon:'none'})
      }, complete:() => { this.navigating = false }})
    },
    navigate(event) {
      if (!this.canNavigate()) return
      const {group, item} = event.currentTarget.dataset
      const section = group === 'merchant' ? this.data.merchantGroup : this.data.groups.find(entry => entry.id === group)
      if (!section) return
      const target = item ? section.items.find(entry => entry.id === item) : section.items[0]
      if (target) this.relaunch(target.url)
    },
    changeStore(event) {
      if (!this.data.canSwitchStore || !this.canNavigate()) return
      const store = this.data.stores[Number(event.detail.value)]
      const previous = api.session().storeId
      if (!store || store.id === previous) return
      const target = this.data.items.find(item => item.id === this.data.current) || this.data.groups[0].items[0]
      api.selectStore(store.id)
      this.relaunch(target.url, () => api.selectStore(previous))
    }
  }
})
