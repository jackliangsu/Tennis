const {withCustomerTheme} = require('../../utils/customer-theme')
const api = require('../../utils/api')
const ui = require('../../utils/ui')
const {availableEnds,buildCourtGrid} = require('../../utils/court-slots')
const {quoteView,checkout} = require('../../utils/customer-commerce')

function bookingDates(today,lastDate) {
  const options = []
  const last = Date.parse(lastDate+'T00:00:00Z')
  for (let day = Date.parse(today+'T00:00:00Z'); day <= last; day += 86400000) {
    const utc = new Date(day)
    const date = utc.toISOString().slice(0,10)
    const weekday = date === today ? '今天' : '周' + '日一二三四五六'[utc.getUTCDay()]
    options.push({date,weekday,monthDay:(utc.getUTCMonth() + 1) + '-' + utc.getUTCDate()})
  }
  return options
}

Page(withCustomerTheme({
  data:{
    date:'',today:'',lastDate:'',dateOptions:[],dateAnchor:'',storeName:'',loading:true,busy:false,error:'',
    courts:[],rows:[],court:null,counts:{},kindLegend:[],ends:[],
    selection:null,quote:null,quoteError:'',detailsOpen:false
  },
  onLoad(options) { this.storeId = options.storeId || '' },
  onShow() { return this.refresh() },
  onUnload() { this.revision++ },
  refresh() { return this.loadCalendar(false) },
  async loadCalendar(keepDates) {
    const revision = this.revision = (this.revision || 0) + 1
    const {date,selection:previous,detailsOpen} = this.data
    this.setData({loading:true,error:'',quoteError:'',selection:null,court:null,quote:null,detailsOpen:false,
      courts:[],rows:[],ends:[],kindLegend:[],counts:{},...(keepDates ? {} : {dateOptions:[]})})
    try {
      const read = day => api.call('customer.calendar',{date:day},{storeId:this.storeId})
      let grid
      try {
        grid = await read(date)
      } catch (err) {
        // A previously selected day can expire at midnight or after a membership change.
        if (!date || revision !== this.revision || err.message !== '超出当前权益的提前预订天数') throw err
        this.setData({dateOptions:[]})
        grid = await read('')
      }
      if (revision !== this.revision) return
      const sameWindow = this.data.dateOptions.length && this.data.today === grid.today && this.data.lastDate === grid.lastDate
      const dates = sameWindow ? {} : {dateOptions:bookingDates(grid.today,grid.lastDate),dateAnchor:'day-' + grid.date}
      this.setData({...grid,...buildCourtGrid(grid.courts,grid.date,'customer'),...dates,loading:false})
      if (previous?.date !== grid.date) return
      const court = grid.courts.find(c => c.id === previous.courtId)
      if (!court) return
      const ends = availableEnds(court.slots,previous.start,true)
      if (ends.includes(previous.end)) {
        await this.chooseRange(court,previous.start,previous.end,ends,detailsOpen)
      }
    } catch (err) {
      if (revision === this.revision) this.setData({loading:false,error:err.message})
    }
  },
  selectDate(e) {
    const {date} = e.currentTarget.dataset
    if (this.data.busy || date === this.data.date || !this.data.dateOptions.some(option => option.date === date)) return
    this.setData({date,selection:null})
    return this.loadCalendar(true)
  },
  slot(e) {
    if (this.data.busy || this.data.loading) return
    const {row,col} = e.currentTarget.dataset
    const cell = this.data.rows[row]?.cells[col]
    if (cell?.status !== 'free') return
    const court = this.data.courts[col]
    const start = this.data.rows[row].start
    const ends = availableEnds(court.slots,start,true)
    if (ends.length) return this.chooseRange(court,start,ends[0],ends)
  },
  changeEnd(e) {
    const {court,selection,ends,busy} = this.data
    const end = ends[Number(e.detail.value)]
    if (!busy && selection && end) return this.chooseRange(court,selection.start,end,ends)
  },
  retryQuote() {
    const {court,selection,ends} = this.data
    if (selection && !this.data.busy) return this.chooseRange(court,selection.start,selection.end,ends)
  },
  async chooseRange(court,start,end,ends,detailsOpen = false) {
    const revision = ++this.revision
    const selection = {date:this.data.date,courtId:court.id,start,end}
    this.setData({court,selection,ends,endIndex:ends.indexOf(end),quote:null,quoteError:'',detailsOpen})
    try {
      const quote = await api.call('customer.bookingQuote',selection,{storeId:this.storeId})
      if (revision === this.revision) this.setData({quote:quoteView(quote)})
    } catch (err) {
      if (revision === this.revision) this.setData({quoteError:err.message,detailsOpen:false})
    }
  },
  showDetails() {
    if (this.data.quote && this.data.selection) this.setData({detailsOpen:true})
  },
  closeDetails() { if (!this.data.busy) this.setData({detailsOpen:false}) },
  submit() {
    return ui.guard(this,async () => {
      const {registered,selection,quote} = this.data
      if (!quote || !selection) return
      if (!registered) return this.selectComponent('#registration-prompt').openPrompt()
      try {
        const order = await api.call('customer.holdBooking',{...selection,expectedDue:quote.due},{storeId:this.storeId})
        this.setData({selection:null,quote:null,detailsOpen:false})
        checkout(order.id,this.storeId)
      } catch (err) {
        if (err.definitive) await this.refresh()
        throw err.definitive ? err : new Error('未收到订单结果，请再次提交以取回原订单，或在个人中心查看我的订单')
      }
    })
  }
}))
