const {withCustomerTheme,syncPageTheme} = require('../../utils/customer-theme')
const api = require('../../utils/api')
const {today, times, confirm, guard} = require('../../utils/ui')

const stateNames = {scheduled:'已安排', completed:'已完成', absent:'缺席', cancelled:'已取消', open:'已发布', closing:'取消中'}
const kindNames = {group:'团课', trial:'体验课', lesson:'私教'}
const hourChoices = Array.from({length:48}, (_, i) => (i + 1) / 2)

function selectOptions(day, selection) {
  const {hours, studentIndex, courtIndex} = selection
  const student = day.students[studentIndex]
  const courses = (student?.courses || []).filter(course => course.startsOn <= day.date &&
    course.expiresOn >= day.date && course.remainingHours >= hours)
    .map(course => ({...course, optionName:course.name + ' · 余 ' + course.remainingHours + ' 课时 · ' + course.expiresOn + ' 到期'}))
  const court = day.courts[courtIndex]
  const free = new Set(court?.free || [])
  const slots = []
  for (const start of free) {
    const index = times.indexOf(start)
    const end = times[index + hours * 2]
    if (end && times.slice(index, index + hours * 2).every(time => free.has(time))) {
      slots.push({start, end, label:start + ' – ' + end})
    }
  }
  const courseIndex = Math.max(0, courses.findIndex(course => course.id === selection.holdingId))
  const slotIndex = Math.max(0, slots.findIndex(slot => slot.start === selection.start))
  return {studentIndex, courtIndex, hours, hourIndex:hourChoices.indexOf(hours), courses, courseIndex, slots, slotIndex}
}

Page(withCustomerTheme({
  data: {date:'', stores:[], storeIndex:0, day:null, view:'schedule', loading:true, busy:false, error:'',
    selection:null, hourChoices},
  onLoad() { this.setData({date:today()}) },
  onShow() { return this.open() },
  onUnload() { this.sequence = (this.sequence || 0) + 1 },
  async open() {
    const sequence = this.sequence = (this.sequence || 0) + 1
    const current = this.data.stores[this.data.storeIndex]?.id || this.themeLinkStore || this.themeStoreId
    this.setData({day:null, stores:[], error:'', loading:true, selection:null})
    try {
      const stores = await api.call('customer.teachingStores', {}, {storeId:''})
      if (sequence !== this.sequence) return
      const registered = stores.length > 0 || (await api.call('customer.registrationStatus')).registered
      if (sequence !== this.sequence) return
      this.setData({stores, registered, storeIndex:Math.max(0, stores.findIndex(s => s.id === current))})
      if (stores.length) await this.loadDay()
      else this.setData({loading:false})
    } catch (e) {
      if (sequence === this.sequence) this.setData({error:e.message, loading:false})
    }
  },
  async loadDay() {
    const store = this.data.stores[this.data.storeIndex]
    if (this.themeStoreId !== store.id) syncPageTheme(this, store.id)
    const sequence = this.sequence = (this.sequence || 0) + 1
    this.setData({day:null, selection:null, loading:true, error:''})
    try {
      const day = await api.call('customer.teachingDay', {date:this.data.date}, {storeId:store.id})
      if (sequence !== this.sequence) return
      const schedule = day.schedule.map(item => ({...item, kindName:kindNames[item.kind],
        statusName:stateNames[item.status], attendeeNames:item.attendees.join('、')}))
      this.setData({day:{...day,schedule}, loading:false, view:this.data.view === 'plan' && !day.canSchedule ? 'schedule' : this.data.view,
        selection:selectOptions(day, {hours:1, studentIndex:0, courtIndex:0})})
    } catch (e) {
      if (sequence === this.sequence) this.setData({error:e.message, loading:false})
    }
  },
  pickDate(e) { this.setData({date:e.detail.value}); return this.loadDay() },
  pickStore(e) { this.setData({storeIndex:Number(e.detail.value)}); return this.loadDay() },
  showView(e) { this.setData({view:e.currentTarget.dataset.view}) },
  select(e) {
    const index = Number(e.detail.value)
    const {day, selection} = this.data
    const field = e.currentTarget.dataset.field
    const next = {...selection, holdingId:selection.courses[selection.courseIndex]?.id, start:selection.slots[selection.slotIndex]?.start}
    if (field === 'hours') next.hours = hourChoices[index]
    else if (field === 'course') next.holdingId = selection.courses[index].id
    else if (field === 'slot') next.start = selection.slots[index].start
    else next[field] = index
    this.setData({selection:selectOptions(day, next)})
  },
  submitLesson() {
    return guard(this, async () => {
      const {day, selection, date, stores, storeIndex} = this.data
      const {students, courts} = day
      const {courses, courseIndex, studentIndex, courtIndex, slots, slotIndex, hours} = selection
      const slot = slots[slotIndex], course = courses[courseIndex]
      if (!day.canSchedule || !slot || !course) return
      const student = students[studentIndex], court = courts[courtIndex]
      if (!await confirm('确认安排私教课', date + ' ' + slot.label + ' · ' + court.name + '\n' +
        student.name + '的「' + course.name + '」将扣减 ' + hours + ' 课时。')) return
      await api.call('customer.scheduleLesson', {date, start:slot.start, end:slot.end,
        memberId:student.id, courtId:court.id, holdingId:course.id}, {storeId:stores[storeIndex].id})
      this.setData({view:'schedule'})
      await this.loadDay()
      wx.showToast({title:'已安排', icon:'success'})
    })
  },
  manage(e) {
    const {id, status} = e.currentTarget.dataset
    return guard(this, async () => {
      const storeId = this.data.stores[this.data.storeIndex].id
      const row = this.data.day.schedule.find(item => item.id === id)
      if (!row) return
      if (status) {
        if (!await confirm('登记体验课到课结果', '将 ' + row.studentName + ' 的到课结果登记为「' + stateNames[status] + '」？每节课仅可登记一次。')) return
        await api.call('customer.attendTrial', {id, status}, {storeId})
      } else {
        if (!await confirm('取消私教课', '确认取消 ' + row.start + ' 的「' + row.title + '」，将课时退回原课程？')) return
        await api.call('customer.cancelLesson', {id}, {storeId})
      }
      await this.loadDay()
      wx.showToast({title:'已办理', icon:'success'})
    })
  }
}, page => page.data.stores[page.data.storeIndex]?.id))
