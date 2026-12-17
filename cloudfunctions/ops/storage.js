// Business queries are staged before commit. Every application write also advances one
// revision document, so a conflicting write (including an inserted query match) retries
// the entire decision. The native transaction uses only supported document operations.
const PREFIX = 'tennis_'
const REVISION = 'operations'
const changed = () => Object.assign(new Error('其他员工刚更新了数据，请重试'), { retryRevision: true })
const copy = value => value == null ? value : JSON.parse(JSON.stringify(value))
const matches = (row, where) => Object.keys(where).every(key => row[key] === where[key])

function keyFor(collection, id) {
  if (typeof id !== 'string' || !id || /[\/\u0000]/.test(id) || id.length > 128) throw new Error('记录编号无效')
  return collection + '/' + id
}

function staged(reader) {
  const changes = new Map()
  return {
    changes,
    async get(collection, id) {
      const key = keyFor(collection, id)
      if (changes.has(key)) return copy(changes.get(key).value)
      return reader.get(collection, id)
    },
    async list(collection, where = {}, idPrefix = '') {
      const rows = new Map((await reader.list(collection, where, idPrefix)).map(row => [row.id, row]))
      for (const item of changes.values()) {
        if (item.collection !== collection || !item.id.startsWith(idPrefix)) continue
        if (item.value && matches(item.value, where)) rows.set(item.id, copy(item.value))
        else rows.delete(item.id)
      }
      return Array.from(rows.values())
    },
    async put(collection, id, data) {
      const value = copy({ ...data, id })
      changes.set(keyFor(collection, id), { collection, id, value })
      return copy(value)
    },
    async remove(collection, id) {
      changes.set(keyFor(collection, id), { collection, id, value: null })
    }
  }
}

async function document(ref, id) {
  try {
    const { data } = await ref.get()
    if (!data || data._openid) return null
    const { _id, _openid, ...body } = data
    return { ...body, id: _id }
  } catch (error) {
    // wx-server-sdk 3.x defaults throwOnNotFound to true for doc.get() in both contexts.
    const missing = 'document.get:fail document with _id ' + id + ' does not exist'
    if (error.message === missing || error.errMsg === missing) return null
    // PG Document also uses -501001 for other failures. Only a missing document is optional.
    const pgMissing = 'document.get:fail -501001 resource system error. Document not found'
    if (error.errCode === -501001 && (error.errMsg === pgMissing || error.message === pgMissing)) return null
    throw error
  }
}

function cloudStorage(database) {
  const coll = (source, name) => source.collection(PREFIX + name)
  const reader = {
    get(name, id) {
      keyFor(name, id)
      return document(coll(database, name).doc(id), id)
    },
    async list(name, filters = {}, idPrefix = '') {
      const rows = []
      let cursor = ''
      for (;;) {
        const where = { ...filters }
        if (idPrefix) {
          // Generated document keys are ASCII; both bounds and ordering use the default _id index.
          const lower = cursor ? database.command.gt(cursor) : database.command.gte(idPrefix)
          where._id = lower.and(database.command.lt(idPrefix + '\uffff'))
        } else if (cursor) {
          where._id = database.command.gt(cursor)
        }
        const { data } = await coll(database, name).where(where).orderBy('_id', 'asc').limit(100).get()
        for (const { _id, _openid, ...row } of data) {
          // Staff and financial records originate only from the server or the admin console.
          if (!_openid) rows.push({ ...row, id: _id })
        }
        if (data.length < 100) return rows
        cursor = data[data.length - 1]._id
      }
    }
  }
  return {
    db: reader,
    async transaction(work) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const before = await reader.get('meta', REVISION)
        const pending = staged(reader)
        const result = await work(pending)
        if (!pending.changes.size) return result
        try {
          await database.runTransaction(async tx => {
            const marker = coll(tx, 'meta').doc(REVISION)
            const current = await document(marker, REVISION)
            if ((before?.version || 0) !== (current?.version || 0)) throw changed()
            for (const { collection, id, value } of pending.changes.values()) {
              const ref = coll(tx, collection).doc(id)
              if (value) {
                const { id: unused, ...data } = value
                await ref.set({ data })
              } else {
                await ref.remove()
              }
            }
            await marker.set({ data: { version: (current?.version || 0) + 1 } })
          })
          return result
        } catch (err) {
          if (!err.retryRevision && err.code !== 'DATABASE_TRANSACTION_CONFLICT' && !/write conflict|transaction conflict/i.test(err.message || '')) throw err
          if (attempt === 7) throw changed()
          await new Promise(resolve => setTimeout(resolve, (attempt + 1) * (10 + Math.random() * 20)))
        }
      }
    }
  }
}

module.exports = { cloudStorage, staged, copy, matches, PREFIX }
