const {createService} = require('../cloudfunctions/ops/service')
const {staged,copy,matches} = require('../cloudfunctions/ops/storage')
const {randomUUID} = require('node:crypto')
function makeHarness(seed = {}, options = {}) {
  const collections = new Map()
  function table(name) {
    if (!collections.has(name)) collections.set(name,new Map())
    return collections.get(name)
  }
  const db = {
    async get(name,id) { return copy(table(name).get(id) || null) },
    async list(name,where={}) { return copy([...table(name).values()].filter(row=>matches(row,where))) },
    async put(name,id,value) { table(name).set(id,copy({...value,id})); return db.get(name,id) },
    async remove(name,id) { table(name).delete(id) }
  }
  const defaultActor = {id:'owner',name:'测试商户',role:'merchant',storeId:'a'}
  table('stores').set('a',{id:'a',name:'A店'})
  table('staff').set('owner',defaultActor)
  for (const [name,rows] of Object.entries(seed)) for (const row of rows) table(name).set(row.id,copy(row))
  let queue = Promise.resolve()
  const storage = { db, transaction(fn) {
    const result = queue.then(async () => {
      const pending = staged(db)
      const data = await fn(pending)
      for (const {collection,id,value} of pending.changes.values()) {
        if (value) await db.put(collection,id,value)
        else await db.remove(collection,id)
      }
      return data
    })
    queue = result.catch(()=>{})
    return result
  }}
  return { db, async run(action,payload={},extra={}) {
    const opts = {...options,...extra}
    const actor = {...defaultActor,...opts.actor}
    table('staff').set(actor.id,actor)
    const storeId = opts.storeId || actor.storeId || 'a'
    if (!table('stores').has(storeId)) table('stores').set(storeId,{id:storeId,name:storeId})
    return createService(storage,{clock:()=>opts.now ?? Date.now()})(actor.id,{action,payload,storeId,requestId:opts.requestId || randomUUID()})
  }}
}
module.exports = {makeHarness}
