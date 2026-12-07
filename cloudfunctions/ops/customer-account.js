'use strict'

const defaultAvatar = '/assets/member-avatar.svg'
const defaultName = number => '网球会员' + number.slice(-4)

async function memberFor(db, openid) {
  const rows = await db.list('members', {openid})
  if (rows.length > 1) throw new Error('微信账号关联了多个会员，请联系门店核对')
  return rows[0] || null
}

async function verifyAvatar(cloud, avatar) {
  const {OPENID:openid, ENV:env} = cloud.getWXContext()
  const match = typeof avatar === 'string' && /^cloud:\/\/([\w-]+)\.[\w-]+\/member-avatars\/([\w-]+)\/[\w-]+\.(?:jpg|jpeg|png|webp)$/i.exec(avatar)
  if (!match || match[1] !== env || match[2] !== openid) throw new Error('请重新选择本人的头像')
  const {fileContent} = await cloud.downloadFile({fileID:avatar}).catch(() => { throw new Error('头像读取失败，请重新选择头像') })
  const isImage = Buffer.isBuffer(fileContent) && fileContent.length > 12 && (
    fileContent.subarray(0,3).toString('hex') === 'ffd8ff' ||
    fileContent.subarray(0,8).toString('hex') === '89504e470d0a1a0a' ||
    (fileContent.toString('ascii',0,4) === 'RIFF' && fileContent.toString('ascii',8,12) === 'WEBP'))
  if (!isImage) throw new Error('头像图片无效，请重新选择')
}

async function verifyPhone(cloud, code) {
  const {APPID:appId, OPENID:openid} = cloud.getWXContext()
  if (!appId || !openid) throw new Error('请在微信小程序内授权手机号')
  let response
  try {
    response = await cloud.openapi.phonenumber.getPhoneNumber({code,openid})
  } catch (error) {
    if ([40029,40163].includes(Number(error.errCode))) throw new Error('手机号授权已失效，请重新授权')
    throw new Error('微信手机号验证暂不可用，请稍后重新授权')
  }
  const info = response?.phoneInfo
  if (response?.errCode !== 0 || info?.watermark?.appid !== appId ||
      typeof info.purePhoneNumber !== 'string' || !/^\d{4,15}$/.test(info.purePhoneNumber) ||
      !/^[1-9]\d{0,2}$/.test(info.countryCode)) throw new Error('微信手机号验证失败，请重新授权')
  return {phone:info.purePhoneNumber, countryCode:String(info.countryCode)}
}

async function register(ctx, p) {
  if (ctx.member) return {number:ctx.member.number}
  if (typeof p.phoneCode !== 'string' || !p.phoneCode.trim() || p.phoneCode.length > 512) throw new Error('请使用微信手机号授权注册')
  const {phone, countryCode} = await ctx.verifyPhone()
  const id = ctx.id()
  const sequence = await ctx.db.get('meta','memberSequence')
  let serial = sequence?.value || 0
  let number
  do {
    serial++
    number = 'M' + String(serial).padStart(8,'0')
  } while ((await ctx.db.list('members',{number})).length)
  await ctx.db.put('meta','memberSequence',{value:serial})
  await ctx.db.put('members',id,{name:defaultName(number), avatar:defaultAvatar, number, openid:ctx.openid, phone, countryCode, balance:0, levelId:'', expiresOn:'', createdAt:ctx.now})
  return {number}
}

async function updateProfile(ctx, p) {
  const member = ctx.member
  if (!member) throw new Error('请先注册会员')
  const changes = {}
  if (p.name !== undefined) {
    const name = typeof p.name === 'string' && p.name.trim()
    if (!name || name.length > 40) throw new Error('请填写 1 至 40 字的昵称')
    changes.name = name
  }
  if (p.avatar !== undefined) {
    if (typeof p.avatar !== 'string' || !p.avatar || p.avatar.length > 600) throw new Error('请重新选择头像')
    await ctx.verifyAvatar(p.avatar)
    changes.avatar = p.avatar
  }
  if (!Object.keys(changes).length) throw new Error('请先修改头像或昵称')
  await ctx.db.put('members',member.id,{...member,...changes})
  return {number:member.number}
}

async function profile(ctx) {
  const member = ctx.member
  if (!member) return {member:null}
  const byMember = {memberId:member.id}
  const [stores, levels, holdings, changes, ledger, lessons, teaching, rules] = await Promise.all([
    ctx.db.list('stores'), ctx.db.list('levels'), ctx.db.list('holdings',byMember),
    ctx.db.list('changes',byMember), ctx.db.list('ledger',byMember), ctx.db.list('lessons',byMember),
    require('./customer-teaching').teachingStores(ctx), ctx.db.get('settings','global')
  ])
  const names = new Map(stores.map(s => [s.id,s.name]))
  const levelName = id => levels.find(level => level.id === id)?.name || '普通会员'
  const active = member.expiresOn >= ctx.today && levels.find(level => level.id === member.levelId)
  const recent = records => records.sort((a,b) => b.createdAt-a.createdAt)
  const context = r => ({id:r.id, storeName:names.get(r.storeId) || '', createdAt:r.createdAt || 0})
  return {
    member:{name:member.name || defaultName(member.number), avatar:member.avatar || defaultAvatar, number:member.number, balance:member.balance || 0,
      expiresOn:member.expiresOn || '', level:levelName(member.levelId), expired:!!member.levelId && member.expiresOn < ctx.today},
    terms:{advanceDays:active?.advanceDays ?? rules?.advanceDays ?? 7, bookingDiscount:active?.bookingDiscount ?? 100,
      groupDiscount:active?.groupDiscount ?? 100, openDiscount:active?.openDiscount ?? 100},
    canTeach:teaching.length > 0,
    balances:recent(ledger.filter(r => r.method === 'balance' && ['adjust','balance','refund'].includes(r.kind))).map(r => ({
      ...context(r), kind:r.kind, delta:r.delta ?? (r.kind === 'balance' ? -r.amount : r.amount),
      after:r.balanceAfter, note:r.note || '', refId:r.refId
    })),
    memberships:recent(changes.filter(r => r.business === 'membership')).map(r => ({
      ...context(r), previous:levelName(r.before?.levelId), level:levelName(r.after?.levelId), expiresOn:r.after?.expiresOn || ''
    })),
    holdings:recent(holdings).map(h => ({...context(h), name:h.name, remainingHours:h.remainingHours, totalHours:h.totalHours,
      startsOn:h.startsOn, expiresOn:h.expiresOn, revoked:!!h.revoked,
      changes:recent(changes.filter(r => r.holdingId === h.id)).map(r => ({...context(r), kind:r.business,
        before:r.before?.remainingHours ?? 0, after:r.after?.remainingHours ?? 0, beforeExpiry:r.before?.expiresOn || '', expiresOn:r.after?.expiresOn || '', note:r.note || ''}))
    })),
    lessons:lessons.sort((a,b) => (b.date+b.start).localeCompare(a.date+a.start)).map(r => ({
      ...context(r), title:r.title, date:r.date, start:r.start, end:r.end, hours:r.hours, courtName:r.courtName, coachName:r.coachName, status:r.status
    }))
  }
}

module.exports = {memberFor, verifyPhone, verifyAvatar, actions:{
  'customer.registrationStatus':ctx => ({registered:!!ctx.member}),
  'customer.register':register, 'customer.profile':profile, 'customer.updateProfile':updateProfile
}, writes:['customer.register','customer.updateProfile']}
