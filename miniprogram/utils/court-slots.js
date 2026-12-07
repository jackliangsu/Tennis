const {business,money} = require('./ui')

const statusLabels = {free:'可订',held:'待支付',blocked:'停用',occupied:'已占用'}
const occupiedLabels = new Map([
  ...['booking','group','open','event','trial'].map(kind => [kind,business[kind]]),
  ['lesson','正式私教课'],['other',statusLabels.occupied]
])

function availableEnds(slots, start, requirePrice) {
  const ends = []
  const first = slots.findIndex(slot => slot.start === start)
  if (first < 0) return ends
  let next = start
  for (const slot of slots.slice(first)) {
    if (slot.start !== next || slot.status !== 'free' || (requirePrice && slot.price == null)) break
    ends.push(slot.end)
    next = slot.end
  }
  return ends
}

function buildCourtGrid(courts, date, mode = '') {
  const byCourt = courts.map(court => new Map(court.slots.map(slot => [slot.start,slot])))
  const times = [...new Set(courts.flatMap(court => court.slots.map(slot => slot.start)))].sort()
  const counts = {free:0,occupied:0,blocked:0,held:0}
  const kinds = new Set()
  const customer = mode === 'customer'
  const showPrices = customer || !mode
  const now = Date.now()
  const rows = times.map(start => {
    const past = Date.parse(date+'T'+start+':00+08:00') <= now
    const cells = courts.map((court,i) => {
      const slot = byCourt[i].get(start)
      const courtId = court.id
      if (!slot) return {courtId,status:'closed',label:'未开放'}
      if (slot.status === 'unavailable') {
        // Older public calendars combine expired and unpriced slots into one status.
        const reason = slot.reason || (past ? 'past' : (slot.price == null ? 'unpriced' : ''))
        const label = {past:'已过时',unpriced:'未定价'}[reason] || '不可订'
        return {...slot,courtId,status:'closed',label}
      }
      if (slot.status === 'free') {
        if (!customer && past) return {...slot,courtId,status:'closed',label:'已过时'}
        if (showPrices && slot.price == null) return {...slot,courtId,status:'closed',label:'未定价'}
      }
      if (!(slot.status in statusLabels)) return {courtId,status:'closed',label:'不可订'}
      counts[slot.status]++
      let occupancyKind = ''
      let label = statusLabels[slot.status]
      if (slot.status === 'occupied') {
        occupancyKind = occupiedLabels.has(slot.kind) ? slot.kind : 'other'
        kinds.add(occupancyKind)
        label = occupiedLabels.get(occupancyKind)
      } else if (slot.status === 'free' && showPrices) {
        label = '¥' + money(slot.price).replace(/\.00$/,'')
      }
      return {...slot,courtId,label,occupancyKind}
    })
    return {start,cells}
  })
  const kindLegend = [...occupiedLabels].filter(([id]) => kinds.has(id)).map(([id,label]) => ({id,label}))
  const gridWidth = customer ? 48 + courts.length * 80 : 62 + courts.length * 112
  return {rows,counts,kindLegend,gridWidth}
}

module.exports = {availableEnds,buildCourtGrid}
