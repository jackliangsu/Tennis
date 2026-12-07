const api = require('./api')
const defaultSkin = require('./default-skin')

const colors = ['primary','onPrimary','accent','pageBackground','text','surface','muted','line',
  'soft','onSoft','header','onHeader','tag','onTag']
const variants = {
  shortcutsStyle:['primary-first','band','outline'],
  upcomingStyle:['schedule','rows'],
  coachesStyle:['portraits','list'],
  decoration:['slash','rule','double-rule','band']
}
const cachePrefix = 'tennis.customerTheme.v1.'
const memory = new Map()
const softOpeningSkins = new Set(['roland-garros','wimbledon','us-open'])

function read(key) {
  try { return wx.getStorageSync(key) } catch (_) { return null }
}

function validSkin(skin) {
  if (!skin || skin.schemaVersion !== 1 || typeof skin.id !== 'string' || !skin.tokens || !skin.home) return false
  const {tokens, home} = skin
  const order = home.sectionOrder
  const modules = defaultSkin.home.sectionOrder
  return colors.every(key => typeof tokens[key] === 'string' && /^#[\da-f]{6}$/i.test(tokens[key])) &&
    Number.isInteger(tokens.radius) && tokens.radius >= 0 && tokens.radius <= 24 &&
    ['sans','serif'].includes(tokens.headingFont) &&
    Array.isArray(order) && order.length === modules.length && modules.every(key => order.includes(key)) &&
    Object.keys(variants).every(key => variants[key].includes(home[key]))
}

function themeData(input) {
  const skin = validSkin(input) ? input : defaultSkin
  const t = skin.tokens
  const declarations = colors.map(key => '--skin-' + key.replace(/[A-Z]/g, c => '-' + c.toLowerCase()) + ':' + t[key])
  declarations.push('--skin-radius:' + t.radius + 'px', '--skin-heading-font:' +
    (t.headingFont === 'serif' ? '"Songti SC","STSong",serif' : '-apple-system,"PingFang SC",sans-serif'))
  let openingBackground = t.header
  let openingText = t.onHeader
  if (softOpeningSkins.has(skin.id)) {
    openingBackground = t.soft
    openingText = t.onSoft
  } else if (skin.name === 'A · 滨江俱乐部') {
    // Imported revisions share a name but receive a new ID when their colors change.
    openingBackground = t.pageBackground
    openingText = t.text
  }
  return {skin, themeStyle:declarations.join(';'), openingBackground,
    openingStyle:'background-color:' + openingBackground + ';color:' + openingText,
    themePageStyle:'background-color:' + t.pageBackground + ';color:' + t.text}
}

function cached(storeId) {
  if (!storeId) return null
  const value = memory.get(storeId) || read(cachePrefix + storeId)
  return value && Number.isSafeInteger(value.version) && value.version >= 0 && validSkin(value.skin) ? value : null
}

function initialTheme(storeId) { return themeData(cached(storeId)?.skin) }

function acceptTheme(storeId, published) {
  const previous = cached(storeId)
  if (!storeId || !published || !validSkin(published.skin) || !Number.isSafeInteger(published.version) ||
      published.version < 0 || (previous && published.version < previous.version)) return themeData(previous?.skin)
  if (previous && previous.version === published.version && JSON.stringify(previous.skin) === JSON.stringify(published.skin)) {
    return themeData(previous.skin)
  }
  const value = {version:published.version, skin:published.skin}
  memory.set(storeId, value)
  try { wx.setStorageSync(cachePrefix + storeId, value) } catch (_) { /* Use this session's copy. */ }
  return themeData(value.skin)
}

function applyNavigation(skin, overlayBackground) {
  if (typeof wx === 'undefined') return
  const barColor = overlayBackground || skin.tokens.header
  const backgroundColor = overlayBackground || skin.tokens.pageBackground
  const rgb = [1,3,5].map(i => parseInt(barColor.slice(i,i+2),16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  const luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
  wx.setNavigationBarColor?.({frontColor:luminance > 0.179 ? '#000000' : '#ffffff',backgroundColor:barColor})
  wx.setBackgroundColor?.({backgroundColor,backgroundColorTop:backgroundColor,backgroundColorBottom:backgroundColor})
}

function show(page, theme) {
  if (page.data.themeStyle !== theme.themeStyle || page.data.skin?.id !== theme.skin.id) page.setData(theme)
  applyNavigation(theme.skin)
}

async function syncPageTheme(page, storeId) {
  if (page.themeHidden) return
  const epoch = page.themeEpoch = (page.themeEpoch || 0) + 1
  page.themeStoreId = storeId
  show(page, initialTheme(storeId))
  if (!storeId) return
  try {
    const published = await api.call('customer.theme', {}, {storeId})
    const theme = acceptTheme(storeId, published)
    if (!page.themeHidden && page.themeEpoch === epoch) show(page, theme)
  } catch (_) { /* A skin read never interrupts the page's own operation. */ }
}

function withCustomerTheme(config, contextualStore) {
  return {
    ...config,
    data:{...themeData(defaultSkin), ...config.data},
    onLoad(options = {}) {
      this.themeLinkStore = options.storeId || ''
      show(this, initialTheme(this.themeLinkStore || read('tennis.customerStore')))
      return config.onLoad?.call(this, options)
    },
    onShow(...args) {
      this.themeHidden = false
      syncPageTheme(this, contextualStore?.(this) || this.themeLinkStore || read('tennis.customerStore') || '')
      return config.onShow?.apply(this, args)
    },
    onHide() {
      this.themeHidden = true
      return config.onHide?.call(this)
    },
    onUnload() {
      this.themeHidden = true
      return config.onUnload?.call(this)
    }
  }
}

module.exports = {themeData, initialTheme, acceptTheme, applyNavigation, syncPageTheme, withCustomerTheme}
