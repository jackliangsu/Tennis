const api=require('../../utils/api')
const ui=require('../../utils/ui')
Page({
  data:{date:'',start:'',endIndex:0,ends:[],courtName:'',mode:'guest',guestName:'',guestPhone:'',member:null,members:[],query:'',methodIndex:0,methods:ui.offlineMethods,quote:null,error:'',busy:false,loading:true},
  async onLoad(args){
    if(!ui.protectedPage())return
    this.setData({date:args.date,start:args.start,courtId:args.courtId})
    await this.loadSlots()
  },
  async loadSlots(){
    this.setData({loading:true,error:''})
    try{
      const {date,start,courtId}=this.data
      const result=await api.call('booking.calendar',{date})
      const court=result.courts.find(c=>c.id===courtId)
      if(!court)throw new Error('未找到本店场地')
      const first=court.slots.findIndex(s=>s.start===start)
      const ends=[]
      if(first>=0) for(const s of court.slots.slice(first)){
        if(s.status!=='free'||s.price==null)break
        ends.push(s.end)
      }
      if(!ends.length)throw new Error('所选时段已不可预订，请返回日历重选')
      this.setData({courtName:court.name,ends,endIndex:0})
      await this.requote()
    }catch(e){this.setData({error:e.message})}finally{this.setData({loading:false})}
  },
  terms(){
    const d=this.data
    return {date:d.date,start:d.start,end:d.ends[d.endIndex],courtId:d.courtId,memberId:d.mode==='member' && d.member?d.member.id:''}
  },
  async requote(){
    const seq=this.sequence=(this.sequence||0)+1
    this.setData({quote:null,error:''})
    if(this.data.mode==='member' && !this.data.member)return
    try{
      const q=await api.call('booking.quote',this.terms())
      if(seq!==this.sequence)return
      this.setData({quote:{...q,originalText:ui.money(q.original),discountText:ui.money(q.original-q.due),dueText:ui.money(q.due),deadline:ui.dateTime(q.cancelAt),
        segments:q.segments.map(s=>({...s,text:ui.money(s.price)}))}})
    }catch(err){if(seq===this.sequence)this.setData({error:err.message})}
  },
  end(e){this.setData({endIndex:Number(e.detail.value)});this.requote()},
  mode(e){
    const mode=e.currentTarget.dataset.mode
    this.setData({mode,methods:mode==='guest'?ui.offlineMethods:ui.methods,methodIndex:0,members:[]})
    this.requote()
  },
  input(e){
    if(e.currentTarget.dataset.key==='query'){
      this.sequence=(this.sequence||0)+1
      this.searchToken=(this.searchToken||0)+1
      this.setData({query:e.detail.value,member:null,members:[],searched:false,quote:null})
    }else ui.input.call(this,e)
  },
  async search(){
    const token=this.searchToken=(this.searchToken||0)+1
    try{const members=await api.call('management.members',{query:this.data.query.trim()})
      if(token===this.searchToken)this.setData({members,searched:true})
    }catch(err){ui.notice(err)}
  },
  choose(e){const member=this.data.members[e.currentTarget.dataset.index];this.setData({member:{...member,balanceText:ui.money(member.balance)},members:[],searched:false});this.requote()},
  submit(){return ui.guard(this,async()=>{
    const d=this.data,q=d.quote
    if(!q)throw new Error('请先核对有效报价')
    if(d.mode==='guest' && !d.guestName.trim())throw new Error('请填写散客称呼')
    const method=d.methods[d.methodIndex]
    if(!method || (method.id==='balance' && (d.mode!=='member' || !d.member))) throw new Error('余额支付须关联会员')
    const who=d.mode==='member'?d.member.name:d.guestName
    if(!await ui.confirm('确认办理订场',who+' · '+d.courtName+' '+d.start+'–'+d.ends[d.endIndex]+'\n'+method.name+' ¥'+ui.money(q.due)+(method.id==='balance'?'，将从会员余额扣除。':'，请核对款项已全额收齐。')))return
    const order=await api.call('booking.create',{...this.terms(),guestName:d.mode==='guest'?d.guestName:'',guestPhone:d.mode==='guest'?d.guestPhone:'',method:method.id,received:q.due,expectedDue:q.due})
    ui.ok('订场已确认')
    wx.redirectTo({url:'/pages/orders/index?id='+encodeURIComponent(order.id)})
  })}
})
