'use strict'

const {PREFIX} = require('../cloudfunctions/ops/storage')

// The cloud reader applies equality filters and paginates in _id order.
const fields = {
  meta: [], requests: [], audit: [['storeId'], ['day'], ['storeId', 'day']],
  stores: [], staff: [['storeId', 'role']], settings: [], levels: [], coaches: [['memberId']],
  members: [['number'], ['openid']], courses: [['storeId']], holdings: [['storeId', 'memberId'], ['storeId'], ['memberId']],
  changes: [['memberId'], ['storeId', 'memberId'], ['storeId', 'refId']],
  courts: [['storeId'], ['storeId', 'number']], prices: [['storeId']],
  resourceDays: [], closures: [['storeId', 'date']],
  activities: [['storeId', 'date'], ['storeId', 'status'], ['storeId']], lessons: [['storeId', 'date'], ['memberId']], trials: [['storeId', 'date']],
  orders: [['status'], ['memberId'], ['wechatSync'], ['method', 'refundStatus'], ['storeId'], ['storeId', 'date'], ['storeId', 'activityId'], ['storeId', 'memberId']],
  ledger: [['memberId'], ['day'], ['storeId', 'day'], ['storeId', 'memberId']]
}
const collections = Object.entries(fields).map(([suffix, groups]) => ({
  name: PREFIX + suffix, acl: 'ADMINONLY',
  indexes: groups.map(keys => ({
    IndexName: 'by_' + keys.join('_'), MgoKeySchema: {
      MgoIsUnique: false,
      MgoIndexKeys: keys.concat('_id').map(Name => ({Name, Direction:'1'}))
    }
  }))
}))

function indexExists(name, indexes, spec) {
  const matches = index => {
    const keys = index.Keys || []
    const expected = spec.MgoKeySchema.MgoIndexKeys
    return keys.length === expected.length && keys.every((k, i) =>
      k.Name === expected[i].Name && String(k.Direction) === expected[i].Direction)
  }
  const named = indexes.find(index => index.Name === spec.IndexName)
  if (named && !matches(named)) throw new Error(name + ' 已有同名索引 ' + named.Name + '，字段不同，请先人工核对')
  return indexes.some(matches)
}

async function initialize(manager, envId, log = console.log) {
  const acl = manager.commonService()
  for (const {name} of collections) {
    await manager.database.createCollectionIfNotExists(name)
    const Param = {EnvId:envId, CollectionName:name}
    const read = () => acl.call({Action:'DescribeDatabaseACL', Param})
    if ((await read()).AclTag !== 'ADMINONLY') {
      await acl.call({Action:'ModifyDatabaseACL', Param:{...Param, AclTag:'ADMINONLY'}})
      if ((await read()).AclTag !== 'ADMINONLY') throw new Error(name + ' 的 ADMINONLY 权限尚未生效，请复跑确认')
    }
    log(name + ' 权限已核验')
  }
  for (const {name, indexes} of collections) {
    if (!indexes.length) continue
    const actual = await manager.database.describeCollection(name)
    if (!Array.isArray(actual.Indexes)) throw new Error('无法核对 ' + name + ' 的既有索引')
    const missing = indexes.filter(spec => !indexExists(name, actual.Indexes, spec))
    if (missing.length) {
      await manager.database.updateCollection(name, {CreateIndexes:missing})
      log(name + ' 已提交 ' + missing.length + ' 个新索引')
    }
  }
}

async function main(args) {
  if (args.length === 1 && args[0] === '--plan') {
    for (const item of collections) {
      const indexes = item.indexes.map(i => i.MgoKeySchema.MgoIndexKeys.map(k => k.Name).join('+'))
      console.log(item.name, item.acl, indexes.length ? indexes.join(', ') : '默认主键')
    }
    console.log('离线预检完成，共 ' + collections.length + ' 个集合')
    return
  }
  if (args.length !== 2 || args[0] !== '--env' || !/^[A-Za-z0-9-]+$/.test(args[1])) {
    throw new Error('用法：node setup/init-db.js --plan 或 node setup/init-db.js --env 云环境ID')
  }
  const envId = args[1]
  const {TENCENTCLOUD_SECRETID:secretId, TENCENTCLOUD_SECRETKEY:secretKey, TENCENTCLOUD_SESSIONTOKEN:token} = process.env
  if (!secretId || !secretKey) throw new Error('请在本机设置 TENCENTCLOUD_SECRETID 和 TENCENTCLOUD_SECRETKEY，临时凭据另需 TENCENTCLOUD_SESSIONTOKEN')
  const CloudBase = require('@cloudbase/manager-node')
  const manager = CloudBase.init({envId,secretId,secretKey,token})
  console.log('准备初始化云开发环境 ' + envId)
  await initialize(manager, envId)
  console.log('集合与权限已就绪，索引可在云开发控制台查看构建状态')
}

if (require.main === module) main(process.argv.slice(2)).catch(error => {
  console.error('初始化未完成：' + error.message)
  process.exitCode = 1
})
module.exports = {collections, initialize}
