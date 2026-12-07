'use strict'

const {recordKey,text,list,image,contentBlocks} = require('./content')
const {requireStoreAddress,navigationPoint} = require('./store-address')
const {mobile} = require('./coaches')
const {summarize} = require('./activities')

const sections = ['banners','articles','guide','contact']
const kinds = {group:'团课',open:'畅打',event:'赛事'}
const guideFields = ['hours','phone','facilities']
const conflict = '内容已被其他管理员更新，请重新载入后核对'
const ensure = (ok, message) => { if (!ok) throw new Error(message) }
const defaultContactDescription = '订场咨询 · 活动报名\n课程咨询 · 改期取消'

function guideContent(value = {}) {
  return Object.fromEntries(Object.entries(value).filter(([key]) => guideFields.includes(key)))
}

function contactForm(value) {
  const field = (key,fallback = '') => typeof value?.[key] === 'string' ? value[key].trim() : fallback
  const title = field('title')
  const description = field('description',defaultContactDescription)
  return {title:title === '添加客服微信' ? '联系客服' : title,
    description:description === '订场咨询 · 改期取消 · 课程顾问' ? defaultContactDescription : description,
    hint:field('hint'),wechat:field('wechat'),phone:field('phone'),qr:field('qr')}
}

function readRecord(ctx, section, id) {
  return ctx.db.get('settings',recordKey(ctx.storeId,section,id))
}

function checkSection(section) {
  ensure(section !== 'team','教练照片和介绍请在门店设置的教练管理中维护')
  ensure(sections.includes(section), '首页模块无效')
}

function activityName(a) {
  return [kinds[a.kind],a.title,a.date,a.start].join(' · ')
}

async function activityChoices(ctx, checkAvailability) {
  const rows = (await ctx.db.list('activities',{storeId:ctx.storeId})).filter(a => Object.hasOwnProperty.call(kinds,a.kind))
    .sort((a,b) => (a.date+a.start).localeCompare(b.date+b.start))
  if (!checkAvailability) return rows.map(a => ({id:a.id,name:activityName(a)}))
  const open = rows.filter(a => a.status === 'open' && a.cutoffAt > ctx.now)
  const available = new Set()
  for (const date of new Set(open.map(a => a.date))) {
    const orders = await ctx.db.list('orders',{storeId:ctx.storeId,date})
    for (const a of open.filter(a => a.date === date)) {
      const state = summarize(a,orders.filter(o => o.activityId === a.id),ctx)
      if (state.accepting && state.available > 0) available.add(a.id)
    }
  }
  return rows.map(a => ({id:a.id,name:activityName(a),bookable:available.has(a.id)}))
}

async function read(ctx, p) {
  ctx.requireAdmin()
  const section = p.section
  checkSection(section)
  const row = await readRecord(ctx,section)
  const result = {storeId:ctx.storeId, version:row?.version || 0, value:row?.value || (['guide','contact'].includes(section) ? {} : [])}
  if (section === 'banners' || section === 'articles') {
    result.activities = await activityChoices(ctx,section === 'banners')
    if (section === 'banners') result.articles = (await readRecord(ctx,'articles'))?.value || []
  }
  if (section === 'contact') result.value = contactForm(result.value)
  if (section === 'guide') {
    const store = await ctx.db.get('stores',ctx.storeId)
    result.address = store?.address || ''
    result.navigationPoint = navigationPoint(store?.navigationPoint)
    result.value = guideContent(result.value)
  }
  return result
}

async function getArticle(ctx, p) {
  ctx.requireAdmin()
  const item = await readRecord(ctx,'article',text(p.id,'文章编号',100,true))
  ensure(item,'请选择本店已保存的文章')
  return {storeId:ctx.storeId,id:p.id,version:item.version,value:item.value}
}

async function activityTarget(ctx, id, onlyBookable) {
  const row = await ctx.db.get('activities',text(id,'场次编号',128,true))
  ensure(row && row.storeId === ctx.storeId && Object.hasOwnProperty.call(kinds,row.kind),'请选择本店活动场次')
  if (onlyBookable) {
    const orders = await ctx.db.list('orders',{storeId:ctx.storeId,activityId:id})
    const state = summarize(row,orders,ctx)
    ensure(state.accepting && state.available > 0,'该场次已截止、取消或满员，请重新选择')
  }
  return activityName(row)
}

async function banners(ctx, value) {
  const result = []
  for (const item of list(value,'轮播图')) {
    const {target} = item
    ensure(['none','activity','article'].includes(target),'请选择有效的跳转目标')
    const banner = {image:image(ctx,item.image,true),description:text(item.description,'图片描述'),target,targetId:'',targetName:''}
    if (target !== 'none') {
      ensure(item.targetId,target === 'article' ? '请选择文章' : '请选择场次')
      banner.targetId = text(item.targetId,'跳转目标',128,true)
      if (target === 'activity') banner.targetName = await activityTarget(ctx,banner.targetId,true)
      else {
        const article = await getArticle(ctx,{id:banner.targetId})
        banner.targetName = article.value.title
      }
    }
    result.push(banner)
  }
  return result
}

async function saveGuideLocation(ctx, p) {
  const store = await ctx.db.get('stores',ctx.storeId)
  ensure(store,'请选择有效门店')
  const address = requireStoreAddress(p.address === undefined ? store.address : p.address)
  const previous = navigationPoint(store.navigationPoint)
  let point = address === store.address ? previous : null
  if (p.navigationPoint !== undefined) {
    point = navigationPoint(p.navigationPoint)
    ensure(point || p.navigationPoint === null,'请在地图上重新选择门店位置')
  }
  if (address !== store.address || point?.latitude !== previous?.latitude || point?.longitude !== previous?.longitude) {
    const updated = {...store,address}
    if (point) updated.navigationPoint = point
    else delete updated.navigationPoint
    await ctx.db.put('stores',ctx.storeId,updated)
  }
}

function guide(ctx, value) {
  const result = {}
  for (const key of guideFields) result[key] = text(value[key],'到店指南')
  return result
}

function contact(ctx, value, previous) {
  // Older editors send only the WeChat ID and QR. Preserve newer fields they omit.
  const fields = {...contactForm(previous),...value}
  const phone = text(fields.phone,'客服手机号',30)
  return {title:text(fields.title,'卡片标题',60),description:text(fields.description,'服务说明',200),
    hint:text(fields.hint,'联系提示',200),phone:phone ? mobile(phone) : '',
    wechat:text(value.wechat,'客服微信号',80),qr:image(ctx,value.qr)}
}

async function article(ctx, value) {
  const blocks = contentBlocks(ctx,value.blocks)
  ensure(blocks.length,'请添加文章正文')
  const activityId = text(value.activityId,'关联场次',128)
  const activityLabel = activityId ? await activityTarget(ctx,activityId,false) : ''
  return {title:text(value.title,'文章标题',100,true),category:text(value.category,'文章分类',50,true),
    cover:image(ctx,value.cover),blocks,activityId,activityLabel}
}

async function saveArticle(ctx, p) {
  const id = p.id ? text(p.id,'文章编号',100,true) : ctx.id()
  const key = recordKey(ctx.storeId,'article',id)
  const current = await ctx.db.get('settings',key)
  ensure(!p.id || current,'文章不存在或不在本店')
  ensure(p.version === (current?.version || 0),conflict)
  const catalogKey = recordKey(ctx.storeId,'articles')
  const catalog = await ctx.db.get('settings',catalogKey)
  const items = catalog?.value || []
  const version = p.version + 1
  let next
  if (p.remove === true) {
    ensure(current,'请选择本店已保存的文章')
    await ctx.db.remove('settings',key)
    next = items.filter(item => item.id !== id)
  } else {
    const value = await article(ctx,p.value)
    await ctx.db.put('settings',key,{storeId:ctx.storeId,version,value})
    const entry = {id,name:value.title,category:value.category,createdAt:current ? items.find(item => item.id === id).createdAt : ctx.now,version}
    next = current ? items.map(item => item.id === id ? entry : item) : [entry,...items]
  }
  await ctx.db.put('settings',catalogKey,{storeId:ctx.storeId,version:(catalog?.version || 0)+1,value:next})
  return {id,version}
}

async function save(ctx,p) {
  ctx.requireAdmin()
  checkSection(p.section)
  ensure(Number.isSafeInteger(p.version) && p.version >= 0,'请重新载入模块后保存')
  ensure(p.remove === true || (p.value && typeof p.value === 'object'),'请核对模块内容')
  if (p.section === 'articles') return saveArticle(ctx,p)
  const id = recordKey(ctx.storeId,p.section)
  const current = await ctx.db.get('settings',id)
  ensure(p.version === (current?.version || 0),conflict)
  ensure(!p.remove,'请编辑模块内容后保存')
  const normalize = {banners,guide,contact}
  const value = await normalize[p.section](ctx,p.value,current?.value)
  if (p.section === 'guide') await saveGuideLocation(ctx,p)
  const version = p.version + 1
  await ctx.db.put('settings',id,{version,value,storeId:ctx.storeId})
  return {id,version}
}

module.exports = {guideContent,contactForm,actions:{'home.read':read,'home.article':getArticle,'home.save':save},writes:['home.save']}
