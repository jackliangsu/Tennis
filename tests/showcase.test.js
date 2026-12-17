'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const {build,stores,slotsFor} = require('../setup/showcase/build')
const {verify} = require('../setup/showcase/verify')
const {prepare,datasets,compare,matchDocument} = require('../setup/showcase/import')
const {env,names} = require('../setup/showcase/cloud')

const images = Object.fromEntries(stores.map(id=>[id,Object.fromEntries(slotsFor(id).map(slot=>
  [slot,'cloud://local.test/home-content/'+id+'/'+slot+(slot==='qr'?'.png':'.jpg')]))]))

test('演示计划拒绝包含目标环境 ID 但与已配置存储桶不符的地址',async t=>{
  const fs = require('node:fs')
  const path = require('node:path')
  const folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'tennis-plan-'))
  const file = path.join(folder,'plan.json')
  const original = process.env.TENNIS_STORAGE_BUCKET
  t.after(()=>{
    if (original === undefined) delete process.env.TENNIS_STORAGE_BUCKET
    else process.env.TENNIS_STORAGE_BUCKET = original
    fs.rmSync(folder,{recursive:true})
  })
  process.env.TENNIS_STORAGE_BUCKET = 'test-' + env + '-invalid'
  await assert.rejects(prepare(file),/TENNIS_STORAGE_BUCKET/)
  assert.equal(fs.existsSync(file),false)
})

test('双馆演示可重现，包含分段价、真实可追溯收退款、场地占用和可打开的图文目标',async()=>{
  const now=Date.parse('2026-11-25T17:00:00+08:00')
  const plan=await build(images,now)
  assert.deepEqual(await build(images,now),plan)
  const report=await verify(plan)
  assert.equal(report.date,'2026-11-25')
  assert.equal(report.reports.length,2)
  assert.ok(report.stats.orders>50 && report.stats.holdings>=6 && report.stats.audit>=30)
  for(const r of report.reports) assert.ok(r.totals.offline>0 && r.totals.balance>0 && r.totals.refund>0)
  const booking=plan.rows.find(row=>row.collection==='orders' && row.id==='ace-riverside-evening-reservation').value
  assert.deepEqual(booking.segments.map(s=>s.price),[4000,6000])
  assert.equal(booking.due,9000)
})

test('两店各八位教练，近 30 天逐店有订场、收款和排期，历史订单可重复生成', async () => {
  const now = Date.parse('2026-11-26T10:16:00+08:00')
  const plan = await build(images,now)
  const profileEntries = new Set()
  for (const storeId of stores) {
    const list = collection => plan.rows.filter(row => row.collection===collection && row.value.storeId===storeId)
    const coaches = list('coaches')
    assert.equal(coaches.length,8)
    assert.equal(new Set(coaches.map(c=>c.value.phone)).size,8)
    for (const coach of coaches) {
      const {blocks} = list('settings').find(row=>row.value.coachId===coach.id).value
      assert.deepEqual(blocks.slice(0,2).map(block=>block.type),['text','text'])
      const [credentialTitle,...credentials] = blocks[0].value.split('\n')
      const [resultTitle,...results] = blocks[1].value.split('\n')
      assert.equal(credentialTitle,'资质认证')
      assert.equal(resultTitle,'比赛成绩')
      assert.ok(credentials.length >= 2 && results.length >= 2)
      for (const line of results) assert.match(line,/^\d{4} .+第[一二三]名$/)
      for (const line of [...credentials,...results]) {
        assert.ok(line.trim() && !profileEntries.has(line),coach.id+' '+line)
        profileEntries.add(line)
      }
      assert.ok(blocks.slice(2).some(block=>block.type==='image'))
    }
    const sessions = [...list('activities'),...list('trials')].map(row=>row.value)
    for (const coach of coaches) assert.ok(sessions.some(s=>s.coachId===coach.id),coach.id)
    const booked = new Set(list('orders').filter(o=>o.value.business==='booking' && o.value.status==='confirmed').map(o=>o.value.date))
    const received = new Set(list('ledger').filter(e=>e.value.kind==='offline' && e.value.amount>0).map(e=>e.value.day))
    for (let day=0;day<30;day++) {
      const date = new Date(Date.UTC(2026,10,26-day)).toISOString().slice(0,10)
      assert.ok(booked.has(date) && received.has(date) && sessions.some(s=>s.date===date),storeId+' '+date)
    }
  }
})

test('北京时间午夜切换演示日，跨年时记录不落在未来且关联场次可报名',async()=>{
  for(const [time,date] of [['2026-12-31T15:59:59Z','2026-12-31'],['2026-12-31T16:00:00Z','2027-01-01']]) {
    const plan=await build(images,Date.parse(time))
    assert.equal(plan.date,date)
    await verify(plan)
  }
})

function importCase() {
  const data=Object.fromEntries(names.map(collection=>[collection,[]]))
  const owner={_id:'o'+'A'.repeat(27),name:'已绑定的管理员',role:'merchant',storeId:'',enabled:true}
  const disabled={_id:'o'+'B'.repeat(27),name:'已停用的前台',role:'desk',storeId:stores[0],enabled:false}
  data.meta=[{_id:'operations',version:4},{_id:'bootstrap',owner:owner._id}]
  data.staff=[owner,disabled]
  data.stores=[{_id:stores[0],name:'旧名称',showcase:true}]
  const rows=stores.map(id=>({collection:'stores',id,value:{name:id,showcase:true}}))
  return {backup:{data},plan:{rows},owner,disabled}
}

test('导入保留已授权和停用的真实微信账号、首次绑定及数据库版本控制',()=>{
  const {backup,plan,owner,disabled}=importCase()
  const {old,desired}=datasets(backup,plan)
  assert.deepEqual([...desired.staff.values()],[owner,disabled])
  assert.deepEqual(desired.meta.get('bootstrap'),old.meta.get('bootstrap'))
  assert.equal(old.meta.get('operations').version,4)
  assert.equal(desired.meta.get('operations').version,5)
  backup.data.staff.push({_id:'o'+'C'.repeat(27),name:'原门店管理员',role:'manager',storeId:'unrelated',enabled:true})
  assert.throws(()=>datasets(backup,plan),/门店/)
})

test('导入只续写未完成的步骤，并拒绝备份之后的并发新增、修改和删除',()=>{
  const {backup,plan}=importCase()
  const tables=datasets(backup,plan)
  const expected=[...tables.desired.stores.values()]
  const original=backup.data.stores[0]
  assert.deepEqual(compare([original],tables,'stores'),{insert:[expected[1]],update:[{prev:original,next:expected[0]}],remove:[]})
  assert.deepEqual(compare([original,expected[1]],tables,'stores'),{insert:[],update:[{prev:original,next:expected[0]}],remove:[]})
  assert.deepEqual(compare(expected,tables,'stores'),{insert:[],update:[],remove:[]})
  assert.throws(()=>compare([...expected,{_id:'other-store',name:'新入驻'}],tables,'stores'),/备份/)
  assert.throws(()=>compare([{...original,concurrentField:true}],tables,'stores'),/备份/)
  assert.throws(()=>compare([],tables,'stores'),/删除/)
})

test('清理条件逐字段匹配嵌套资料，并校验数组的位置和长度', () => {
  const first = {type:'text', value:'江畔一号场'}
  const second = {type:'image', value:'riverside.jpg'}
  const doc = {_id:'guide', content:{blocks:[first, second]}}
  const query = matchDocument(doc)
  assert.deepEqual(query, {
    _id:'guide', 'content.blocks':{$size:2},
    'content.blocks.0.type':'text', 'content.blocks.0.value':'江畔一号场',
    'content.blocks.1.type':'image', 'content.blocks.1.value':'riverside.jpg'
  })
  const reordered = {value:first.value, type:first.type}
  assert.deepEqual(matchDocument({_id:'guide', content:{blocks:[reordered, second]}}), query)
})
