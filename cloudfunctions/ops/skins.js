'use strict'

const {createHash} = require('crypto')
const {recordKey} = require('./content')
const presets = require('./skin-presets.json')
const byId = new Map(presets.map(skin => [skin.id,skin]))
const defaultSkin = presets[0]
const sections = defaultSkin.home.sectionOrder
const enums = {
  headingFont:['sans','serif'],
  shortcutsStyle:['primary-first','band','outline'],
  upcomingStyle:['schedule','rows'],
  coachesStyle:['portraits','list'],
  decoration:['slash','rule','double-rule','band']
}
const kind = 'skinDefinition'
const skinPrefix = 'skin_'
const ensure = (ok, message) => { if (!ok) throw new Error(message) }

function checkKeys(object, keys, path) {
  ensure(object && typeof object === 'object' && !Array.isArray(object),path + '必须是 JSON 对象')
  for (const field of Object.keys(object)) {
    ensure(keys.includes(field),path + '含有不支持的字段 ' + field.slice(0,48))
  }
}

function enumValue(key, value) {
  ensure(enums[key].includes(value),'选项 ' + key + ' 的取值无效')
  return value
}

function skinDefinition(code) {
  ensure(typeof code === 'string' && code.trim(),'请粘贴皮肤 JSON 代码')
  ensure(Buffer.byteLength(code,'utf8') <= 16384,'皮肤代码不能超过 16 KiB')
  let input
  try { input = JSON.parse(code) } catch { throw new Error('皮肤代码不是有效的 JSON') }
  checkKeys(input,['schemaVersion','name','base','tokens','home'],'皮肤')
  ensure(input.schemaVersion === 1,'仅支持 schemaVersion 为 1 的皮肤')
  ensure(typeof input.name === 'string' && input.name.trim() && input.name.trim().length <= 40 &&
    !/[\u0000-\u001f\u007f]/.test(input.name),'皮肤名称须为 1 至 40 个字符')
  const base = byId.get(input.base === undefined ? defaultSkin.id : input.base)
  ensure(base,'基础皮肤 base 必须是内置皮肤编号')
  const tokens = {...base.tokens}
  if (input.tokens !== undefined) {
    checkKeys(input.tokens,Object.keys(tokens),'配色与字体 tokens ')
    for (const [key,value] of Object.entries(input.tokens)) {
      if (key === 'radius') {
        ensure(Number.isInteger(value) && value >= 0 && value <= 24,'圆角 radius 须为 0 至 24 的整数')
        tokens.radius = value
      } else if (key === 'headingFont') {
        tokens.headingFont = enumValue(key,value)
      } else {
        ensure(typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value),'颜色 ' + key + ' 须为 #RRGGBB 格式')
        tokens[key] = value.toUpperCase()
      }
    }
  }
  const home = {...base.home,sectionOrder:[...base.home.sectionOrder]}
  if (input.home !== undefined) {
    checkKeys(input.home,Object.keys(home),'首页设置 home ')
    for (const [key,value] of Object.entries(input.home)) {
      if (key === 'sectionOrder') {
        ensure(Array.isArray(value) && value.length === sections.length && sections.every(s => value.includes(s)),
          '首页顺序 sectionOrder 须完整排列七个模块，每个模块各一次')
        home.sectionOrder = value
      } else {
        home[key] = enumValue(key,value)
      }
    }
  }
  return {schemaVersion:1,name:input.name.trim(),base:base.id,tokens,home}
}

async function prepareImport(ctx, code) {
  const definition = skinDefinition(code)
  // The normalized definition always uses the preset's key order.
  const digest = createHash('sha256').update(JSON.stringify(definition)).digest('hex')
  const id = skinPrefix + digest.slice(0,27)
  const existing = await ctx.db.get('settings',id)
  if (existing) return {skin:existing.skin,existing:true}
  const headId = recordKey('','skinRevisions',definition.name)
  const head = await ctx.db.get('settings',headId)
  const revision = (head?.revision || 0) + 1
  return {skin:{id,...definition,revision},headId}
}

// Keep the source definition intact for revision hashes. Older clients choose their
// homepage button layout from the theme returned by these endpoints.
function displaySkin(skin) {
  return {...skin,home:{...skin.home,shortcutsStyle:'outline'}}
}

async function preview(ctx, {code}) {
  ctx.requireMerchant()
  const {skin} = await prepareImport(ctx,code)
  return {skin:displaySkin(skin)}
}

async function importSkin(ctx, {code}) {
  ctx.requireMerchant()
  const {skin,existing,headId} = await prepareImport(ctx,code)
  if (!existing) {
    await ctx.db.put('settings',skin.id,{kind,skin,createdAt:ctx.now})
    await ctx.db.put('settings',headId,{revision:skin.revision})
  }
  return {skin:displaySkin(skin)}
}

async function findSkin(db, id) {
  if (byId.has(id)) return byId.get(id)
  if (typeof id !== 'string' || !/^skin_[0-9a-f]{27}$/.test(id)) return null
  const row = await db.get('settings',id)
  return row?.kind === kind ? row.skin : null
}

async function storeTheme(ctx) {
  const active = await ctx.db.get('settings',recordKey(ctx.storeId,'activeSkin'))
  const skin = active && await findSkin(ctx.db,active.skinId)
  return {skin:displaySkin(skin || defaultSkin),version:active?.version || 0}
}

async function publicTheme(ctx) {
  ensure(ctx.store && ctx.store.enabled !== false,'门店已停用或不存在，请返回首页重新选店')
  return storeTheme(ctx)
}

async function list(ctx) {
  ctx.requireAdmin()
  const {skin,version} = await storeTheme(ctx)
  const records = await ctx.db.list('settings',{},skinPrefix)
  const imports = records.filter(row => row.kind === kind)
  imports.sort((a,b) => b.createdAt - a.createdAt || b.skin.revision - a.skin.revision || a.id.localeCompare(b.id))
  return {skins:[...presets,...imports.map(row => row.skin)].map(displaySkin),active:{skinId:skin.id,version}}
}

async function apply(ctx, {skinId,version}) {
  ctx.requireAdmin()
  ensure(Number.isSafeInteger(version) && version >= 0,'请选择有效的门店发布版本')
  const [chosen,active] = await Promise.all([findSkin(ctx.db,skinId),storeTheme(ctx)])
  ensure(chosen,'请选择已导入或内置的皮肤')
  ensure(version === active.version,'门店皮肤已被其他管理员更新，请刷新后重新选择')
  ctx.auditDetails = {previousSkinId:active.skin.id}
  if (chosen.id === active.skin.id) return {skinId,version}
  const next = {skinId,version:version + 1}
  await ctx.db.put('settings',recordKey(ctx.storeId,'activeSkin'),{storeId:ctx.storeId,...next})
  return next
}

module.exports = {
  actions:{'skin.preview':preview,'skin.import':importSkin,'skin.list':list,'skin.apply':apply,'customer.theme':publicTheme},
  writes:['skin.import','skin.apply'],
  storeTheme
}
