const {withCustomerTheme} = require('../../utils/customer-theme')
const api = require('../../utils/api')
const ui = require('../../utils/ui')
async function uploadAvatar(page, path) {
  if (page.uploadedAvatar?.path === path) return page.uploadedAvatar.fileID
  const {openid} = await api.call('session.identity')
  const extension = (path.match(/\.(png|jpe?g|webp)$/i) || [null,'jpg'])[1].toLowerCase()
  const cloudPath = 'member-avatars/' + openid + '/' + api.id() + '.' + extension
  let result
  try {
    result = await wx.cloud.uploadFile({cloudPath,filePath:path})
  } catch (_) { throw new Error('头像上传失败，请重试') }
  if (!result.fileID) throw new Error('头像上传失败，请重试')
  page.uploadedAvatar = {path,fileID:result.fileID}
  return result.fileID
}

const courseLabels = {courseGrant:'课程发放',courseAdjust:'权益调整',courseRevoke:'课程收回',lessonBook:'排课扣课',lessonCancel:'取消退课'}
Page(withCustomerTheme({
  data:{loading:true,error:'',member:null,tab:'courses',expanded:'',busy:false,storeQuery:''},
  onLoad({storeId}) { this.setData({storeQuery:storeId ? '?storeId=' + encodeURIComponent(storeId) : ''}) },
  onShow() { return this.refresh() },
  onHide() { this.revision++ },
  async refresh() {
    const revision = this.revision = (this.revision || 0) + 1
    const prompt = this.selectComponent('#registration-prompt')
    const shouldPrompt = !prompt?.data.visible && !prompt?.data.busy
    this.setData({loading:true,error:''})
    try {
      const data = await api.call('customer.profile')
      if (revision !== this.revision) return
      const discount = rate => rate === 100 ? '原价' : rate / 10 + ' 折'
      const terms = data.terms
      const decorate = row => ({...row, time:ui.dateTime(row.createdAt)})
      this.setData({...data, balance:ui.money(data.member?.balance),
        benefits:terms ? '订场 '+discount(terms.bookingDiscount)+' · 团课 '+discount(terms.groupDiscount)+' · 畅打 '+discount(terms.openDiscount) : '',
        holdings:(data.holdings || []).map(h => ({...h,changes:h.changes.map(r => ({...decorate(r),label:courseLabels[r.kind] || '课时变动'}))})),
        lessons:data.lessons || [], memberships:(data.memberships || []).map(decorate),
        balances:(data.balances || []).map(r => ({...decorate(r), delta:(r.delta >= 0 ? '+' : '') + ui.money(r.delta),
          after:r.after == null ? '' : ui.money(r.after)})), loading:false}, () => {
        if (data.member === null && shouldPrompt && revision === this.revision) {
          this.selectComponent('#registration-prompt')?.openPrompt()
        }
      })
    } catch (error) { if (revision === this.revision) this.setData({error:error.message,loading:false,member:null}) }
  },
  orders() {
    return this.selectComponent('#registration-prompt').enterMemberPage('/pages/customer-orders/index' + this.data.storeQuery)
  },
  editProfile() {
    const {member} = this.data
    this.uploadedAvatar = null
    this.originalName = member.name
    this.setData({editing:true,draftName:member.name,avatarPath:'',profileHint:''})
  },
  cancelEdit() { this.setData({editing:false,avatarPath:'',draftName:'',profileHint:''}) },
  chooseAvatar(e) {
    if (e.detail.avatarUrl) this.setData({avatarPath:e.detail.avatarUrl,profileHint:''})
  },
  nicknameInput(e) { this.setData({draftName:e.detail.value,profileHint:''}) },
  reviewNickname(e) {
    if (!e.detail.pass || e.detail.timeout) {
      this.nicknameRejected = (this.nicknameRejected || 0) + 1
      this.setData({draftName:'',profileHint:'昵称未通过微信校验，请重新填写'})
    }
  },
  saveProfile(e) {
    return ui.guard(this,async () => {
      const name = (e.detail.value.nickname || '').trim()
      if (!name || name.length > 40) {
        this.setData({profileHint:'请填写 1 至 40 字的昵称'})
        return
      }
      const reviewed = this.nicknameRejected
      const changes = {}
      if (name !== this.originalName) changes.name = name
      const {avatarPath} = this.data
      if (avatarPath) changes.avatar = await uploadAvatar(this,avatarPath)
      if (this.nicknameRejected !== reviewed) return
      if (Object.keys(changes).length) await api.call('customer.updateProfile',changes)
      this.cancelEdit()
      await this.refresh()
      ui.ok('资料已保存')
    })
  },
  selectTab(e) { this.setData({tab:e.currentTarget.dataset.tab}) },
  toggle(e) { const id = e.currentTarget.dataset.id; this.setData({expanded:id === this.data.expanded ? '' : id}) }
}))
