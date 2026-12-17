'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const {isDeepStrictEqual: equal} = require('node:util')
const {build, assets, stores} = require('./build')
const {verify} = require('./verify')
const {appid, env, names, cli, rows, snapshot, writeNew, read} = require('./cloud')
const configuredBucket = {
  'zyn-dev-d7gl0gzw76684ddcc': '7a79-zyn-dev-d7gl0gzw76684ddcc-1562647410'
}[env]

async function prepare(file, now = Date.now()) {
  const bucket = process.env.TENNIS_STORAGE_BUCKET || configuredBucket
  const valid = configuredBucket ? bucket === configuredBucket :
    bucket && /^[a-z0-9-]+-[0-9]+$/.test(bucket) && bucket.slice(0,bucket.lastIndexOf('-')).endsWith('-' + env)
  assert.ok(valid, '请核对目标环境的 TENNIS_STORAGE_BUCKET')
  const images = Object.fromEntries(stores.map(id => [id, {}]))
  for (const asset of assets()) images[asset.store][asset.slot] = 'cloud://' + env + '.' + bucket + '/' + asset.cloudPath
  const plan = {appid, env, ...await build(images,now)}
  const result = await verify(plan)
  writeNew(file, plan)
  return result
}

function records(data) {
  return new Map(data.map(doc => [doc._id, doc]))
}

function datasets(backup, plan) {
  const desired = Object.fromEntries(names.map(name => [name, new Map()]))
  const old = {}
  for (const name of names) {
    assert.ok(Array.isArray(backup.data[name]), '备份缺少集合 ' + name)
    old[name] = records(backup.data[name])
  }
  for (const {collection, id, value} of plan.rows) {
    assert.ok(desired[collection] && collection !== 'meta' && collection !== 'requests')
    assert.ok(!desired[collection].has(id) && !('_id' in value) && !('_openid' in value))
    desired[collection].set(id, {_id:id, ...value})
  }
  // Keep bootstrap, the SDK revision, and existing WeChat authorizations.
  desired.meta = new Map(old.meta)
  const marker = desired.meta.get('operations')
  assert.ok(Number.isSafeInteger(marker?.version), '缺少数据库版本标记')
  desired.meta.set('operations', {...marker, version:marker.version + 1})
  for (const doc of old.staff.values()) {
    const retiredExample = doc.enabled === false && doc.storeId === 'demo-east' &&
      ((doc._id === '343243' && doc.role === 'manager') || (doc._id === '453543' && doc.role === 'desk'))
    if (retiredExample || desired.staff.has(doc._id)) continue
    assert.ok(doc.role === 'merchant' || desired.stores.has(doc.storeId), '已有受权员工仍绑定即将替换的门店')
    desired.staff.set(doc._id, doc)
  }
  assert.ok([...desired.staff.values()].some(doc => doc.role === 'merchant' && doc.enabled !== false && old.staff.has(doc._id)), '缺少原商户管理员')
  return {old, desired}
}

function compare(current, {old, desired}, name) {
  const found = records(current)
  const insert = [], update = [], remove = []
  for (const doc of found.values()) {
    const prev = old[name].get(doc._id)
    const next = desired[name].get(doc._id)
    if (equal(doc, next)) continue
    assert.ok(equal(doc, prev), '云端已有备份之外的改动：' + name)
    if (next) update.push({prev, next})
    else remove.push(doc._id)
  }
  for (const doc of desired[name].values()) {
    if (!found.has(doc._id)) {
      assert.ok(!old[name].has(doc._id), '备份记录被其他操作删除：' + name)
      insert.push(doc)
    }
  }
  return {insert, update, remove}
}

// MongoDB compares embedded documents by key order. Match scalar values by their
// paths so the backup's JSON field order does not affect compare-and-write queries.
function matchDocument(doc) {
  const query = {}
  function field(key, value) {
    if (Array.isArray(value)) {
      query[key] = {$size:value.length}
      value.forEach((item, i) => field(key+'.'+i, item))
    } else if (value && typeof value === 'object' && Object.keys(value).length) {
      for (const [name, item] of Object.entries(value)) field(key+'.'+name, item)
    } else {
      query[key] = value
    }
  }
  for (const [name, value] of Object.entries(doc)) field(name, value)
  return query
}

function updateBody(prev, next) {
  const set = {}, unset = {}
  for (const [key,value] of Object.entries(next)) {
    if (key !== '_id' && !equal(prev[key],value)) set[key] = value
  }
  for (const key of Object.keys(prev)) if (!(key in next)) unset[key] = ''
  return {...Object.keys(set).length && {$set:set}, ...Object.keys(unset).length && {$unset:unset}}
}

async function change(name, action, parameters, state) {
  const args = ['--action',action,'--collection-name','tennis_'+name]
  for (const [key, value] of Object.entries(parameters)) {
    if (key === 'is-multi') args.push('--is-multi')
    else {
      const file = path.join(state.folder, crypto.randomUUID() + '-' + key + '.json')
      fs.writeFileSync(file, JSON.stringify(value), {mode:0o600})
      args.push('--'+key+'-file', file)
    }
  }
  const result = await state.write('cloud_db_write_doc',args,name+' '+action)
  const expected = parameters.documents?.length || parameters.query?.$or?.length || 1
  const changed = result.data?.insertedCount ?? result.data?.matchedCount ?? result.data?.deletedCount
  if (Number.isInteger(changed)) assert.equal(changed,expected,'云端变更笔数不符：'+name)
}

async function syncMedia(state) {
  const files = assets()
  const missing = []
  for (const store of stores) {
    const listing = await cli('cloud_query_storage',['--action','list','--cloud-path','home-content/'+store+'/'])
    assert.ok(Array.isArray(listing.data?.files), '无法读取门店云存储目录')
    const listed = JSON.stringify(listing.data.files)
    missing.push(...files.filter(file => file.store === store && !listed.includes(path.basename(file.cloudPath))))
  }
  if (missing.length) {
    const folder = path.join(state.folder,'home-content')
    for (const file of missing) {
      const target = path.join(state.folder,file.cloudPath)
      fs.mkdirSync(path.dirname(target),{recursive:true,mode:0o700})
      fs.copyFileSync(file.file,target)
    }
    // Upload only missing, content-addressed files; the local tree contains no existing cloud files.
    await state.write('cloud_manage_storage',['--action','upload','--is-directory','--cloud-path','home-content','--local-path',folder],'演示图片')
  }
  for (const file of files) {
    const tmp = path.join(state.folder, path.basename(file.cloudPath))
    const hashFile = () => crypto.createHash('sha256').update(fs.readFileSync(tmp)).digest('hex')
    if (!missing.length && fs.existsSync(tmp) && hashFile() === file.hash) continue
    await cli('cloud_manage_storage',['--action','download','--cloud-path',file.cloudPath,'--local-path',tmp])
    assert.equal(hashFile(), file.hash, '云存储校验失败：' + file.cloudPath)
  }
}

async function importPlan(backupFile, planFile, folder) {
  const backup = read(backupFile), plan = read(planFile)
  for (const source of [backup, plan]) {
    assert.equal(source.env, env)
    assert.equal(source.appid, appid)
  }
  const checks = await verify(plan)
  const tables = datasets(backup, plan)
  const pendingFile = path.join(folder,'pending.json')
  async function finishPending() {
    if (!fs.existsSync(pendingFile)) return
    const pending = read(pendingFile)
    const reply = await cli('polling_task_result',['--task-id',pending.taskId])
    if (reply.status !== 'success' || reply.result?.success === false) throw new Error(pending.title+'：'+reply.status+'。请在微信开发者工具核对该任务。任务号 '+pending.taskId)
    fs.unlinkSync(pendingFile)
  }
  const state = {folder, async write(tool,args,title) {
    const result = await cli(tool,args)
    if (result.taskId && result.status === 'pending') {
      writeNew(pendingFile,{taskId:result.taskId,title})
      console.log('请在微信开发者工具确认：'+title)
      // Give the operator time to confirm in the IDE, then check this same task once.
      await new Promise(resolve => setTimeout(resolve, 15000))
      await finishPending()
      return result
    }
    if (result.status && result.status !== 'success') throw new Error(title+'：'+result.status)
    return result
  }}
  await finishPending()
  const current = await snapshot()
  for (const name of names) compare(current.data[name], tables, name)
  await syncMedia(state)
  const checkRevision = async () => {
    const doc = (await rows('meta',{_id:'operations'}))[0]
    assert.ok(equal(doc, tables.old.meta.get('operations')), '导入期间有业务写入，请核对备份')
  }
  // When resuming, reread each collection. Old data stays available until the new records exist.
  const order = names.filter(n => n !== 'stores' && n !== 'meta').concat('stores','meta')
  for (const phase of ['write','clean']) for (const name of order) {
    if (phase === 'write' && name === 'meta') continue
    const diff = compare(await rows(name),tables,name)
    if (phase === 'write') {
      for (let i=0; i<diff.insert.length; i+=100) {
        await checkRevision()
        await change(name,'insert',{documents:diff.insert.slice(i,i+100)},state)
      }
      for (const {prev,next} of diff.update) {
        await checkRevision()
        await change(name,'update',{query:matchDocument(prev),update:updateBody(prev,next)},state)
      }
    } else {
      assert.ok(!diff.insert.length && (!diff.update.length || name === 'meta'), '导入期间记录发生变化：'+name)
      if (diff.remove.length) {
        await checkRevision()
        // Delete only rows whose full baseline still matches, including nested objects.
        await change(name,'delete',{query:{$or:diff.remove.map(id => matchDocument(tables.old[name].get(id)))},'is-multi':true},state)
      }
      if (name === 'meta') for (const {prev,next} of diff.update) {
        await checkRevision()
        await change(name,'update',{query:matchDocument(prev),update:updateBody(prev,next)},state)
      }
    }
  }
  const final = await snapshot()
  for (const name of names) {
    const diff = compare(final.data[name],tables,name)
    assert.ok(!diff.insert.length && !diff.update.length && !diff.remove.length, '云端核验未通过：'+name)
  }
  return checks
}

async function apply(backupFile, planFile) {
  const folder = planFile+'.work'
  fs.mkdirSync(folder,{recursive:true,mode:0o700})
  const lock = path.join(folder,'apply.lock')
  const fd = fs.openSync(lock,'wx',0o600)
  try {
    fs.writeFileSync(fd,String(process.pid))
    return await importPlan(backupFile,planFile,folder)
  } finally {
    fs.closeSync(fd)
    fs.unlinkSync(lock)
  }
}

if (require.main === module) (async () => {
  const [op, a, b] = process.argv.slice(2)
  if (op === 'prepare' && a) console.log(JSON.stringify(await prepare(a),null,2))
  else if (op === 'apply' && a && b) console.log(JSON.stringify(await apply(a,b),null,2))
  else throw new Error('用法：prepare 计划文件 | apply 备份文件 计划文件')
})().catch(error=>{console.error(error.message);process.exitCode=1})
module.exports = {prepare,apply,datasets,compare,matchDocument}
