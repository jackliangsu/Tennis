const {withCustomerTheme} = require('../../utils/customer-theme')
const api = require('../../utils/api')
const {serviceProvider} = require('../../config')
const {dateTime} = require('../../utils/ui')
const {preview,saveImage} = require('../../utils/customer-media')

Page(withCustomerTheme({
  data:{kind:'',entry:null,loading:true,error:''},
  onLoad({kind,storeId,id}) {
    this.storeId = storeId || ''
    this.contentId = id || ''
    this.version = 0
    this.setData({kind})
    const titles = {article:'场馆动态',coach:'教练介绍',provider:'技术支持'}
    wx.setNavigationBarTitle({title:titles[kind] || '门店内容'})
  },
  onUnload() { this.version++ },
  async onShow() {
    const {kind} = this.data
    if (kind === 'contact') {
      wx.reLaunch({url:'/pages/customer-home/index?section=contact&storeId='+encodeURIComponent(this.storeId),
        fail:() => this.setData({loading:false,error:'请返回场馆首页查看客服微信'})})
      return
    }
    const version = ++this.version
    this.setData({entry:null,loading:true,error:''})
    try {
      let entry
      if (kind === 'provider') entry = {...serviceProvider,qr:serviceProvider.qrImage || ''}
      else {
        if (!this.storeId) throw new Error('请从门店首页重新打开')
        entry = await api.call('customer.content',{kind,id:this.contentId},{storeId:this.storeId})
      }
      if (version !== this.version) return
      if (entry.blocks) entry.blocks = entry.blocks.map((block,index) => ({...block,key:index}))
      if (entry.createdAt) entry.day = dateTime(entry.createdAt).slice(0,10)
      this.setData({entry,loading:false})
    } catch (error) {
      if (version === this.version) this.setData({error:error.message,loading:false})
    }
  },
  home() { wx.reLaunch({url:'/pages/customer-home/index'}) },
  copy() { if (this.data.entry?.wechat) wx.setClipboardData({data:this.data.entry.wechat}) },
  preview(e) { return preview(e.currentTarget.dataset.src) },
  saveQr() { return saveImage(this.data.entry?.qr) },
  activity() {
    if (this.data.entry?.activity) wx.navigateTo({url:'/pages/customer-activities/index?storeId='+encodeURIComponent(this.storeId)+
      '&activityId='+encodeURIComponent(this.data.entry.activity.id)})
  },
  contactStore() {
    const phoneNumber = this.data.entry?.phone
    if (phoneNumber) return wx.makePhoneCall({phoneNumber})
    const pages = getCurrentPages()
    const home = pages[pages.length-2]
    if (home?.route === 'pages/customer-home/index') {
      home.requestedSection = 'guide'
      wx.navigateBack()
    } else wx.reLaunch({url:'/pages/customer-home/index?section=guide&storeId='+encodeURIComponent(this.storeId)})
  }
}))
