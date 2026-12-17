const test = require('node:test')
const assert = require('node:assert/strict')
const {cloudStorage} = require('../cloudfunctions/ops/storage')

// The legacy SDK and PG Document report a missing document differently.
function wxDatabase(options={}) {
  let rows = new Map()
  let attempts = 0
  const collection = (table, name) => ({
    doc(id) {
      const key = name + '/' + id
      return {
        async get() {
          if (options.error) throw options.error
          if (table.has(key)) return {data:{_id:id,...structuredClone(table.get(key))}}
          if (options.nullOnMissing) return {data:null}
          if (options.pgDocument) {
            const errMsg = 'document.get:fail -501001 resource system error. Document not found'
            throw Object.assign(new Error(errMsg), {errCode:-501001,errMsg})
          }
          const error = new Error('document.get:fail document with _id ' + id + ' does not exist')
          error.errCode = -1
          error.errMsg = error.message
          throw error
        },
        async set({data}) {
          assert.ok(data && !('_id' in data) && !('id' in data))
          table.set(key,structuredClone(data))
          return {stats:{created:1,updated:0}}
        },
        async remove() {
          return {stats:{removed:table.delete(key) ? 1 : 0}}
        }
      }
    }
  })
  return {
    collection(name) { return collection(rows,name) },
    async runTransaction(callback) {
      attempts++
      if (options.beforeCommit) options.beforeCommit(rows,attempts)
      const snapshot = new Map(rows)
      const value = await callback({collection:name=>collection(snapshot,name)})
      if (options.commitError) throw options.commitError
      rows = snapshot
      return value
    }
  }
}

test('a missing wx document and missing first revision resolve cleanly inside and outside the transaction',async () => {
  for (const options of [{},{nullOnMissing:true},{pgDocument:true}]) {
    const storage = cloudStorage(wxDatabase(options))
    assert.equal(await storage.db.get('staff','new-openid'),null)
    const result = await storage.transaction(async tx => {
      assert.equal(await tx.get('staff','new-openid'),null)
      await tx.put('staff','new-openid',{name:'首位管理员'})
      return 'ok'
    })
    assert.equal(result,'ok')
    assert.deepEqual(await storage.db.get('staff','new-openid'),{id:'new-openid',name:'首位管理员'})
    assert.equal((await storage.db.get('meta','operations')).version,1)
    await storage.transaction(tx=>tx.remove('staff','new-openid'))
    assert.equal(await storage.db.get('staff','new-openid'),null)
  }
})

test('collection, permission and commit failures propagate without treating them as missing documents',async () => {
  const failure = Object.assign(new Error('document.get:fail -501001 resource system error. Database unavailable'),{errCode:-501001})
  await assert.rejects(cloudStorage(wxDatabase({error:failure})).db.get('staff','employee'),err=>err === failure)
  for (const cause of ['collection does not exist','document.get:fail permission denied','network timeout']) {
    const error = new Error(cause)
    await assert.rejects(cloudStorage(wxDatabase({error})).db.get('staff','employee'),err=>err === error)
  }
  const error = new Error('no database connection')
  const storage = cloudStorage(wxDatabase({commitError:error}))
  await assert.rejects(storage.transaction(tx=>tx.put('members','m1',{balance:123})),err=>err === error)
  assert.equal(await storage.db.get('members','m1'),null)
})

test('concurrent commit retries business decisions against fresh data and commits the recalculated balance',async () => {
  const storage = cloudStorage(wxDatabase({
    beforeCommit(rows,attempt) {
      if (attempt === 1) {
        rows.set('tennis_meta/operations',{version:1})
        rows.set('tennis_members/m1',{balance:5000})
      }
    }
  }))
  let evaluated = 0
  const result = await storage.transaction(async tx => {
    evaluated++
    const member = await tx.get('members','m1')
    const balance = (member ? member.balance : 0) + 1000
    await tx.put('members','m1',{balance})
    return balance
  })
  assert.equal(evaluated,2)
  assert.equal(result,6000)
  assert.equal((await storage.db.get('members','m1')).balance,6000)
  assert.equal((await storage.db.get('meta','operations')).version,2)
})
