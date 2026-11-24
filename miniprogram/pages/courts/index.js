const api=require('../../utils/api')
const ui=require('../../utils/ui')
const weekdays=['每天','星期日','星期一','星期二','星期三','星期四','星期五','星期六']
const courtForm=()=>({id:'',name:'',number:'',open:16,close:44})
const priceForm=()=>({id:'',target:0,scope:0,date:ui.today(),weekday:0,start:16,end:36,price:''})
Page({
  data:{admin:false,courts:[],prices:[],targets:[],form:'',court:courtForm(),price:priceForm(),times:ui.times,weekdays,scopes:['常规价','指定日期'],tab:'courts',busy:false,error:''},
  onLoad(options={}){
    this.fromCalendar=options.from==='calendar'
    this.setData({tab:options.tab==='prices' || (this.fromCalendar && !options.tab) ? 'prices' : 'courts'})
  },
  onShow(){
    if(!ui.protectedPage())return
    const admin=!this.fromCalendar && ['merchant','manager'].includes(api.session().actor.role)
    this.setData({admin,...(!admin ? {form:''} : {})})
    wx.setNavigationBarTitle({title:admin ? '场地管理' : '场地与价格'})
    this.load()
  },
  async load(){
    try{const {courts,prices}=await api.call('booking.config')
      const targets=[{id:'',name:'门店默认价'},...courts]
      const result=prices.map(p=>({...p,amount:ui.money(p.price),scopeName:p.date || weekdays[p.weekday+1],targetName:(targets.find(c=>c.id===p.courtId)||targets[0]).name}))
      this.setData({courts,targets,prices:result.sort((a,b)=>a.targetName.localeCompare(b.targetName)||a.start.localeCompare(b.start)),error:''})
    }catch(err){this.setData({error:err.message})}
  },
  tab(e){this.setData({tab:e.currentTarget.dataset.tab,form:''})},
  close(){this.setData({form:''})},
  editCourt(e){
    if(!this.data.admin)return
    const c=this.data.courts[e.currentTarget.dataset.i]
    this.setData({form:'court',court:c?{...c,open:ui.times.indexOf(c.open),close:ui.times.indexOf(c.close)}:courtForm()})
  },
  editPrice(e){
    if(!this.data.admin)return
    const p=this.data.prices[e.currentTarget.dataset.i]
    this.setData({form:'price',price:p?{id:p.id,target:this.data.targets.findIndex(c=>c.id===p.courtId),scope:p.date?1:0,date:p.date||ui.today(),weekday:p.weekday+1,start:ui.times.indexOf(p.start),end:ui.times.indexOf(p.end),price:ui.money(p.price)}:priceForm()})
  },
  input:ui.input,
  save(){ui.guard(this,async()=>{
    if(!this.data.admin || !this.data.form)return
    if(this.data.form==='court'){
      const c=this.data.court
      await api.call('booking.saveCourt',{id:c.id,name:c.name,number:c.number,open:ui.times[c.open],close:ui.times[c.close]})
    }else{
      const p=this.data.price
      await api.call('booking.savePrice',{id:p.id,courtId:this.data.targets[p.target].id,date:Number(p.scope)===1?p.date:'',weekday:Number(p.weekday)-1,start:ui.times[p.start],end:ui.times[p.end],price:ui.cents(p.price)})
    }
    this.close();await this.load();ui.ok('已保存')
  })},
  removePrice(e){ui.guard(this,async()=>{if(this.data.admin && await ui.confirm('删除价格规则','删除后，此时段将使用下一条适用规则。已有订单保留原价。')){
    await api.call('booking.removePrice',{id:e.currentTarget.dataset.id});await this.load()
  }})}
})
