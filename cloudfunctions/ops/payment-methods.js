'use strict'

// Older clients and orders distinguish several ways to collect money at the counter.
const offlineMethods = new Set(['offline', 'cash', 'offlineWechat', 'card', 'other'])

function paymentMethod(method) {
  return offlineMethods.has(method) ? 'offline' : method
}

function isOfflineEntry(entry) {
  if (!entry.method) return entry.kind === 'offline'
  return entry.kind !== 'wechat' && paymentMethod(entry.method) === 'offline'
}

module.exports = {paymentMethod, isOfflineEntry}
