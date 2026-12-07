const { requireStoreAddress } = require('./store-address')

const defaultRules = { advanceDays: 7, cancelHours: { booking: 2, group: 2, open: 2, event: 24 } }

async function bootstrap(ctx, payload) {
  if (!ctx.bootstrapOpenid || ctx.actor.id !== ctx.bootstrapOpenid) throw new Error('请先由云环境负责人配置首位管理员 OpenID')
  if (await ctx.db.get('meta', 'bootstrap')) throw new Error('首位管理员已经绑定，请联系商户管理员授权')
  const firstStore = { name: '主门店', enabled: true }
  if (payload.address !== undefined) firstStore.address = requireStoreAddress(payload.address)
  await ctx.db.put('stores', 'main', firstStore)
  await ctx.db.put('staff', ctx.actor.id, { name: '商户管理员', role: 'merchant', storeId: '', enabled: true })
  await ctx.db.put('settings', 'global', defaultRules)
  await ctx.db.put('meta', 'bootstrap', { createdAt: ctx.now })
  return { id: 'main' }
}

async function sample(ctx) {
  ctx.requireMerchant()
  if (await ctx.db.get('meta', 'sampleData')) return { id: 'sampleData' }
  const items = [
    ['stores','demo-east',{name:'东馆 · 体验',address:'示例地址：ACE 网球体验园区东区 1 号',enabled:true}],
    ['stores','demo-west',{name:'西馆 · 体验',address:'示例地址：ACE 网球体验园区西区 2 号',enabled:true}],
    ['levels','demo-silver',{name:'体验银卡',advanceDays:14,bookingDiscount:90,groupDiscount:90,openDiscount:90}],
    ['members','demo-member',{name:'林同学（体验）',number:'DEMO1001',balance:0,levelId:'demo-silver',expiresOn:'2099-12-31'}],
    ['coaches','demo-coach',{name:'陈教练（体验）',storeId:'demo-east',phone:'13800000001'}],
    ['coaches','demo-west-coach',{name:'陈教练（体验）',storeId:'demo-west',phone:'13800000001'}]
  ]
  for (const storeId of ['demo-east','demo-west']) {
    for (const number of ['01','02','03']) items.push(['courts',storeId+'-'+number,{storeId,number,name:number+' 号场',open:'08:00',close:'22:00'}])
    for (const [start,end,price] of [['08:00','18:00',4000],['18:00','22:00',6000]]) {
      items.push(['prices',storeId+'-'+start.slice(0,2),{storeId,courtId:'',date:'',weekday:-1,start,end,price}])
    }
  }
  for (const [collection,id,value] of items) {
    if (await ctx.db.get(collection,id)) throw new Error('体验数据编号已被使用，导入已停止')
    await ctx.db.put(collection,id,value)
  }
  await ctx.db.put('meta','sampleData',{createdAt:ctx.now})
  return {id:'sampleData'}
}
module.exports = {
  actions: {'system.bootstrap':bootstrap,'system.sample':sample},
  writes: ['system.bootstrap','system.sample']
}
