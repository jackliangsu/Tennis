'use strict'

const {createHash} = require('crypto')

// Keep the original ID at the first store. Other stores also retain the old ID
// as an alias so existing courses, trials and reservations remain usable.
function profiles(row) {
  if (row.storeId) return [row]
  const {id, storeIds, ...fields} = row
  const stores = [...new Set(storeIds || [])]
  return stores.map((storeId, index) => ({
    ...fields, id: index === 0 ? id : createHash('sha256').update(JSON.stringify([id, storeId])).digest('hex').slice(0, 32),
    storeId, legacyId: id
  }))
}

function forStore(rows, storeId) {
  return rows.flatMap(profiles).filter(coach => coach.storeId === storeId)
}

function matchesId(coach, id) {
  return !!id && (coach.id === id || coach.legacyId === id)
}

function localCourseCoaches(course, coaches) {
  return (course.coachIds || []).map(id => coaches.find(coach => matchesId(coach, id))?.id || id)
}

async function findCoach(ctx, id, rows) {
  const local = forStore(rows || await ctx.db.list('coaches'), ctx.storeId)
  const coach = local.find(item => matchesId(item, id))
  if (!coach) throw new Error('请选择当前门店的教练')
  return coach
}

function mobile(value) {
  const phone = typeof value === 'string' && value.trim().replace(/[\s()-]/g, '').replace(/^(?:\+86|0086)/, '')
  if (!phone || !/^1[3-9]\d{9}$/.test(phone)) throw new Error('请填写有效的 11 位教练手机号')
  return phone
}

function samePersonProfiles(rows, coach) {
  const all = rows.flatMap(profiles)
  // A legacy shared profile identified one person before phone numbers existed.
  // A store can keep using that history while it completes its own profile.
  const legacyPhones = new Map()
  for (const profile of all) {
    if (!profile.legacyId || !profile.phone) continue
    if (!legacyPhones.has(profile.legacyId)) legacyPhones.set(profile.legacyId, new Set())
    legacyPhones.get(profile.legacyId).add(profile.phone)
  }
  function identity(profile) {
    if (profile.phone) return profile.phone
    const known = legacyPhones.get(profile.legacyId)
    return known?.size === 1 ? [...known][0] : 'legacy:' + (profile.legacyId || profile.id)
  }
  const person = identity(coach)
  return all.filter(profile => identity(profile) === person)
}

module.exports = {profiles, forStore, matchesId, localCourseCoaches, findCoach, mobile, samePersonProfiles}
