'use strict'

const {recordKey} = require('./content')
const {navigationPoint} = require('./store-address')
const {storeTheme} = require('./skins')
const {guideContent,contactForm} = require('./home-settings')
const {summarize} = require('./activities')
const {forStore} = require('./coaches')
const {coachMedia,merchantProfile} = require('./management')
const kinds = ['group','open','event']

function requireStore(ctx) {
  if (!ctx.store || ctx.store.enabled === false) throw new Error('门店已停用或不存在，请返回首页重新选店')
}

async function setting(ctx, section, id) {
  const row = await ctx.db.get('settings',recordKey(ctx.storeId,section,id))
  return row?.value
}

function publicContact(value) {
  const contact = contactForm(value)
  const hasWechat = /[^/／\s]/.test(contact.wechat)
  if (!contact.qr && !hasWechat && !contact.phone) return null
  if (!contact.title) contact.title = '联系客服'
  if (!contact.hint) {
    if (contact.qr) contact.hint = '扫一扫二维码，加我为朋友。'
    else if (hasWechat) contact.hint = '微信搜索下方账号，加我为朋友。'
    else contact.hint = '点击下方手机号，联系门店客服。'
  }
  return contact
}

async function bookableActivities(ctx) {
  requireStore(ctx)
  const rows = await ctx.db.list('activities',{storeId:ctx.storeId,status:'open'})
  const future = rows.filter(a => kinds.includes(a.kind) && a.cutoffAt > ctx.now)
  const dates = [...new Set(future.map(a => a.date))]
  const ordersByDate = new Map(await Promise.all(dates.map(async date => [
    date,await ctx.db.list('orders',{storeId:ctx.storeId,date})
  ])))
  const result = []
  for (const a of future) {
    const orders = ordersByDate.get(a.date).filter(o => o.activityId === a.id)
    const {accepting,available} = summarize(a,orders,ctx)
    if (accepting && available) {
      const {id,kind,title,date,start,end,fee,courtName,coachName} = a
      result.push({id,kind,title,date,start,end,fee,available,courtName,coachName})
    }
  }
  return result.sort((a,b) => (a.date+a.start).localeCompare(b.date+b.start) || a.id.localeCompare(b.id))
}

async function coachCards(ctx) {
  const rows = forStore(await ctx.db.list('coaches'),ctx.storeId).filter(c => c.enabled !== false)
  return Promise.all(rows.map(async ({id,name}) => ({id,name,photo:(await coachMedia(ctx,id)).photo || ''})))
}

async function home(ctx, {preferredStoreId}) {
  const [rows,profile] = await Promise.all([ctx.db.list('stores'),merchantProfile(ctx.db)])
  const merchantName = profile.name
  const stores = rows.filter(s => s.enabled !== false)
    .map(({id,name,address,navigationPoint:pin}) => {
      const point = navigationPoint(pin)
      return {id,name,address:address || '',...(point && {navigationPoint:point})}
    })
  const store = !preferredStoreId || stores.length === 1 ? stores[0] : stores.find(s => s.id === preferredStoreId)
  if (!store) return {stores,merchantName,store:null,content:null}
  ctx = {...ctx,storeId:store.id,store}
  const [activities,coaches,catalog = [],savedBanners = [],guide = {},contact = {},theme] = await Promise.all([
    bookableActivities(ctx),coachCards(ctx),setting(ctx,'articles'),setting(ctx,'banners'),setting(ctx,'guide'),setting(ctx,'contact'),
    storeTheme(ctx).catch(() => null)
  ])
  const activityIds = new Set(activities.map(a => a.id))
  const articleIds = new Set(catalog.map(a => a.id))
  const banners = savedBanners.filter(b => b.image && (b.target === 'none' ||
    (b.target === 'article' && articleIds.has(b.targetId)) || (b.target === 'activity' && activityIds.has(b.targetId))))
    .map(({image,description,target,targetId}) => ({image,description,target,targetId}))
  const featured = new Set(banners.filter(b => b.target === 'activity').map(b => b.targetId))
  const upcoming = activities.filter(a => !featured.has(a.id)).slice(0,3)
  const articles = await Promise.all(catalog.slice().sort((a,b) => b.createdAt-a.createdAt).slice(0,3).map(async entry => {
    const article = await setting(ctx,'article',entry.id)
    return article && {id:entry.id,category:article.category,title:article.title,cover:article.cover || '',createdAt:entry.createdAt}
  }))
  const storeContact = publicContact(contact)
  return {stores,merchantName,store,theme,content:{banners,upcoming,coaches,articles:articles.filter(Boolean),
    guide:guideContent(guide),contact:storeContact,hasContact:!!storeContact}}
}

async function content(ctx, {kind,id}) {
  requireStore(ctx)
  const {name,address} = ctx.store
  if (kind === 'contact') {
    const contact = publicContact(await setting(ctx,'contact'))
    if (!contact) throw new Error('门店暂无客服微信')
    return {name,...contact}
  }
  if (!id || typeof id !== 'string' || id.length > 128) throw new Error('请选择本店内容')
  if (kind === 'coach') {
    const coach = forStore(await ctx.db.list('coaches'),ctx.storeId).find(c => c.id === id && c.enabled !== false)
    if (!coach) throw new Error('教练档案已下架，请返回首页')
    const {photo,blocks} = await coachMedia(ctx,id)
    const guide = (await setting(ctx,'guide')) || {}
    return {name:coach.name,photo,blocks,phone:guide.phone || '',address:address || ''}
  }
  if (kind === 'article') {
    const [article,catalog = []] = await Promise.all([setting(ctx,'article',id),setting(ctx,'articles')])
    const entry = catalog.find(a => a.id === id)
    if (!article || !entry) throw new Error('场馆动态已移除，请返回首页')
    const {title,cover,category,blocks,activityId} = article
    let activity = null
    if (activityId) {
      const row = await ctx.db.get('activities',activityId)
      if (row && row.storeId === ctx.storeId && kinds.includes(row.kind) && row.status === 'open' && row.cutoffAt > ctx.now) {
        const orders = await ctx.db.list('orders',{storeId:ctx.storeId,activityId})
        if (summarize(row,orders,ctx).available > 0) activity = {id:row.id,title:row.title}
      }
    }
    return {title,cover,category,blocks,createdAt:entry.createdAt,activity}
  }
  throw new Error('内容类型无效')
}

module.exports = {actions:{'customer.home':home,'customer.content':content},writes:[],bookableActivities}
