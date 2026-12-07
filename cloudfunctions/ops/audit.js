const merchantActions = new Set([
  'management.saveStore', 'management.enableStore', 'management.disableStore',
  'management.saveMerchantProfile', 'management.saveRules', 'management.saveLevel', 'management.saveAdmin',
  'system.sample', 'system.bootstrap'
])

function auditFields(action, result, storeId) {
  if (action === 'skin.import') return {action,scope:'merchant',storeId:'',refId:result.skin.id,revision:result.skin.revision}
  if (action === 'skin.apply') return {action,scope:'store',storeId,refId:result.skinId,version:result.version}
  if (action === 'management.saveStaff') {
    if (result?.role === 'merchant' || result?.role === 'manager') action = 'management.saveAdmin'
    if (result?.role === 'desk') action = 'management.saveDesk'
  }
  if (!merchantActions.has(action)) return { action, scope: 'store', storeId }
  let targetStore = ''
  if (['management.saveStore', 'management.enableStore', 'management.disableStore'].includes(action)) {
    targetStore = result?.id || storeId
  } else if (action === 'management.saveAdmin' && result?.role === 'manager') {
    targetStore = result.storeId
  }
  return { action, scope: 'merchant', storeId: targetStore }
}

async function auditRecord(db, row) {
  if (row.scope) return row
  let result = { id: row.refId }
  if (row.action === 'management.saveStaff' || row.action === 'management.saveAdmin') {
    // Older staff entries shared one action. Use the role saved at the time of the grant.
    const request = await db.get('requests', row.id)
    result = request?.result
  }
  const fields = auditFields(row.action, result, row.storeId)
  return { ...row, ...fields }
}

module.exports = { auditFields, auditRecord }
