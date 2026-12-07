const test = require('node:test')
const assert = require('node:assert/strict')
const {buildCourtGrid} = require('../miniprogram/utils/court-slots')

test('顾客日历按所有场地的时间对齐，识别云端状态及旧版未分类占用',() => {
  const courts = [
    {id:'a',slots:[{start:'07:00',status:'unavailable',reason:'past',price:4000},
      {start:'07:30',status:'occupied',kind:'group'},{start:'08:00',status:'occupied'}]},
    {id:'b',slots:[{start:'07:30',status:'unavailable',reason:'unpriced',price:null},
      {start:'08:00',status:'free',price:4050},{start:'08:30',status:'free',price:0}]}
  ]
  const {rows,counts,kindLegend} = buildCourtGrid(courts,'2024-01-01','customer')
  assert.deepEqual(rows.map(row => row.start),['07:00','07:30','08:00','08:30'])
  assert.deepEqual(rows.map(row => row.cells.map(cell => cell.label)),[
    ['已过时','未开放'],['团课','未定价'],['已占用','¥40.50'],['未开放','¥0']
  ])
  assert.deepEqual(counts,{free:2,occupied:2,blocked:0,held:0})
  assert.deepEqual(kindLegend,[{id:'group',label:'团课'},{id:'other',label:'已占用'}])
  assert.deepEqual(rows[3].cells.map(cell => cell.courtId),['a','b'])
})
