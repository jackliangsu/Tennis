const test = require('node:test')
const assert = require('node:assert/strict')
const { makeHarness } = require('./support')

const now = Date.parse('2026-11-24T14:00:00+08:00')
const subject = { id: 'member', name: '林同学', number: 'T10001', balance: 0, levelId: '', expiresOn: '' }
const desk = { actor: { id: 'deskB', name: 'B店前台', storeId: 'b', role: 'desk' }, storeId: 'b' }
const managerA = { actor: { id: 'managerA', name: 'A店店长', storeId: 'a', role: 'manager' }, storeId: 'a' }
function setup() {
  return makeHarness({
    members: [subject], stores: [{ id: 'a', name: 'A店' }, { id: 'b', name: 'B店' }],
    levels: [{ id: 'silver', name: '银卡', advanceDays: 14, bookingDiscount: 90, groupDiscount: 90, openDiscount: 90 }],
    coaches: [{ id: 'coachA', name: '陈教练', storeIds: ['a'] }, { id: 'coachB', name: '赵教练', storeIds: ['b'] }]
  }, { now })
}

test('新建门店只需名称，旧客户端在创建时提供的初始地址仍须有效', async () => {
  const h = setup()
  const create = address => h.run('management.saveStore', { name: '新门店', address })
  const draft = await h.run('management.saveStore', { name:'新馆' })
  assert.equal(draft.name,'新馆')
  for (const invalid of [null, '', '　 \t', 123]) {
    await assert.rejects(create(invalid), /请填写门店地址/)
  }
  await assert.rejects(create('路'.repeat(201)), /200/)
  assert.equal((await h.db.list('stores')).length, 3)
  const address = '路'.repeat(200)
  const store = await create(' ' + address + ' ')
  assert.equal(store.enabled, true)
  assert.equal(store.address, address)
  assert.equal((await h.db.get('stores', store.id)).address, address)
})

test('门店管理修改名称时保留到店指南的位置，旧表单不能覆盖地址或选点',async () => {
  const h = setup()
  const original = {name:'A店', address:'东路', navigationPoint:{latitude:31,longitude:121}, enabled:false}
  await h.db.put('stores','a',original)
  const rename = fields => h.run('management.saveStore',{id:'a',name:'新店名',...fields})
  assert.deepEqual(await rename({}),{...original,id:'a',name:'新店名'})
  await rename({address:'东路'})
  for (const edit of [{address:'西路'},{navigationPoint:null},{navigationPoint:{latitude:30,longitude:120}}]) {
    await assert.rejects(rename(edit), /到店指南/)
  }
  assert.deepEqual(await h.db.get('stores','a'),{...original,id:'a',name:'新店名'})
})

test('仅商户管理员能操作门店和查看完整列表，其他员工只取得本店编号、名称和营业状态', async () => {
  const h = setup()
  const storeA = await h.run('management.saveStore', { id: 'a', name: 'A店' })
  const storeB = await h.run('management.saveStore', { id: 'b', name: 'B店' })
  const storeC = await h.run('management.saveStore', { name: 'C店', address: '公园路 3 号' })
  assert.deepEqual((await h.run('session.open')).stores, [storeA, storeB, storeC])
  assert.deepEqual((await h.run('management.config', {}, { storeId: 'b' })).store, storeB)

  for (const [employee, assigned, other] of [[managerA, storeA, storeB], [desk, storeB, storeA]]) {
    const summary = { id: assigned.id, name: assigned.name, enabled: true }
    assert.deepEqual((await h.run('session.open', {}, employee)).stores, [summary])
    assert.deepEqual((await h.run('management.config', {}, employee)).store, summary)
    await assert.rejects(h.run('management.config', {}, { ...employee, storeId: other.id }), /没有此门店的权限/)
    const fields = { name: '未获授权门店', address: '示例路 4 号' }
    await assert.rejects(h.run('management.saveStore', fields, employee), /商户管理员/)
    await assert.rejects(h.run('management.saveStore', { ...fields, id: assigned.id }, employee), /商户管理员/)
    for (const action of ['management.enableStore', 'management.disableStore']) {
      await assert.rejects(h.run(action, {}, employee), /商户管理员/)
      await assert.rejects(h.run(action, {}, { ...employee, storeId: other.id }), /没有此门店的权限/)
    }
  }
  assert.deepEqual(await h.db.list('stores'), [storeA, storeB, storeC])
})

test('商户资料仅商户管理员可改名，覆盖所有门店并按商户记一条操作日志',async () => {
  const h = setup()
  const save = (name,version,opts) => h.run('management.saveMerchantProfile',{name,version},opts)
  const initial = await h.run('session.open')
  assert.equal(initial.merchantName,'ACE网球')
  assert.equal(initial.merchantProfileVersion,0)
  for (const actor of [desk,managerA]) await assert.rejects(save('越权改名',0,actor),/商户管理员/)
  for (const name of ['  ',null,'名'.repeat(151)]) await assert.rejects(save(name,0),/商户名称/)
  const opts = {requestId:'rename-merchant-001'}
  const result = await save(' 新网球俱乐部 ',0,opts)
  assert.equal(result.name,'新网球俱乐部')
  assert.deepEqual(await save(' 新网球俱乐部 ',0,opts),result)
  await assert.rejects(save('过期修改',0,{storeId:'b'}),/重新载入/)
  for (const employee of [managerA,desk]) {
    const session = await h.run('session.open',{},employee)
    assert.equal(session.merchantName,result.name)
    assert.equal(session.merchantProfileVersion,undefined)
  }
  for (const id of ['a','b','unknown']) {
    const page = await h.run('customer.home',{preferredStoreId:id})
    assert.equal(page.merchantName,result.name)
    assert.equal(page.store?.name,{a:'A店',b:'B店'}[id])
  }
  const logs = await h.run('management.merchantAudit',{merchantOnly:true})
  assert.deepEqual(logs.map(l=>[l.action,l.storeId]),[['management.saveMerchantProfile','']])
})

test('商户入口的配置和报表独立授权，本店人员表单不能改动商户角色', async () => {
  const h = setup()
  await assert.rejects(h.run('management.config', {merchantScope:true}, managerA), /商户管理员/)
  await assert.rejects(h.run('booking.report', {merchantScope:true,date:'2026-11-24'}, managerA), /商户管理员/)
  await assert.rejects(h.run('booking.trace', {merchantScope:true,refId:'order'}, managerA), /商户管理员/)
  const employee = {openid:'merchant-account', role:'merchant', name:'商户管理员'}
  await h.run('management.saveStaff', employee)
  await assert.rejects(h.run('management.saveStaff', {...employee,storeOnly:true,role:'desk'}), /本店前台/)
  assert.equal((await h.db.get('staff', employee.openid)).role, 'merchant')
})

test('门店前台只管理本店前台，商户管理授权可单独管理管理员', async () => {
  const h = setup()
  const local = {openid:'desk-local', name:'张前台'}
  await h.run('management.saveAdmin', {openid:'manager-local', name:'店长', role:'manager', storeId:'a'})
  await h.run('management.saveDesk', {openid:'desk-other', name:'异店前台'}, {storeId:'b'})
  const created = await h.run('management.saveDesk', local, managerA)
  assert.equal(created.role, 'desk')
  assert.equal(created.storeId, 'a')
  await h.run('management.saveDesk', {...local, name:'张同学', enabled:false})
  for (const actor of [managerA, {}]) {
    const list = (await h.run('management.config', {}, actor)).staff
    assert.deepEqual(list.map(s => [s.id, s.name, s.enabled]), [['desk-local', '张同学', false]])
    for (const openid of ['manager-local', 'owner', 'desk-other']) {
      const before = await h.db.get('staff', openid)
      await assert.rejects(h.run('management.saveDesk', {...local, openid, enabled:false}, actor), /本店前台/)
      assert.deepEqual(await h.db.get('staff', openid), before)
    }
    await assert.rejects(h.run('management.saveDesk', {...local, role:'manager'}, actor), /本店前台/)
  }
  await assert.rejects(h.run('management.saveStaff', {...local, role:'manager', storeOnly:false}, managerA), /本店前台/)
  await assert.rejects(h.run('management.saveDesk', local, {...managerA, storeId:'b'}), /门店的权限/)
  await assert.rejects(h.run('management.saveDesk', local, desk), /管理员/)
  assert.equal((await h.run('management.saveDesk', {...local, enabled:true}, managerA)).enabled, true)
  assert.ok((await h.run('management.config', {merchantScope:true})).staff.some(s => s.id === 'manager-local'))
})

test('只有商户管理员可授权两种管理员角色，按当前门店列出门店管理员', async () => {
  const h = setup()
  const grant = (openid, role, options = {}) => h.run('management.saveAdmin',
    {openid, name:openid, role, ...(role === 'manager' ? {storeId:options.storeId || 'a'} : {})}, options)
  const otherStore = {storeId:'b'}
  await h.run('management.saveDesk', {openid:'clerk',name:'前台'})
  const merchant = await grant('all-stores', 'merchant')
  assert.equal(merchant.storeId, '')
  await grant('local-manager','manager')
  const other = await grant('other-manager','manager',otherStore)
  assert.equal(other.storeId,'b')
  for (const [options, expected] of [[{}, 'local-manager'], [otherStore, 'other-manager']]) {
    const cfg = await h.run('management.config', {merchantScope:true}, options)
    assert.deepEqual(cfg.staff.map(s => s.id).sort(), ['all-stores', expected, 'owner'].sort())
  }
  for (const actor of [managerA, desk]) {
    await assert.rejects(grant('unauthorized','manager', actor), /商户管理员/)
    await assert.rejects(h.run('management.saveStaff',
      {openid:'unauthorized',name:'测试',role:'manager',storeId:actor.storeId,merchantScope:true},actor), /商户管理员/)
  }
  await assert.rejects(h.run('management.saveAdmin', {openid:'all-stores',name:'错误角色',role:'desk',storeOnly:true}), /管理授权仅支持/)
  await assert.rejects(h.run('management.saveStaff', {openid:'all-stores',name:'错误角色',role:'desk'}), /管理授权仅支持/)
  assert.deepEqual(await h.db.get('staff','all-stores'), merchant)
  await grant('clerk','manager')
  assert.deepEqual((await h.run('management.config')).staff, [])
})

test('门店管理员须选中有效门店，改绑时授权和操作日志归属目标门店', async () => {
  const h = setup()
  const account = {openid:'manager', name:'店长', role:'manager'}
  for (const storeId of [undefined,'','missing','b']) {
    await assert.rejects(h.run('management.saveAdmin', {...account,storeId}), /所属门店/)
  }
  assert.equal(await h.db.get('staff',account.openid), null)
  await h.run('management.saveAdmin', {...account,storeId:'a'})
  await h.run('management.saveAdmin', {...account,storeId:'b'}, {storeId:'b'})
  assert.equal((await h.db.get('staff',account.openid)).storeId,'b')
  const filter = {merchantScope:true}
  assert.ok(!(await h.run('management.config',filter)).staff.some(s => s.id === account.openid))
  assert.ok((await h.run('management.config',filter,{storeId:'b'})).staff.some(s => s.id === account.openid))
  const entries = await h.db.list('audit',{action:'management.saveAdmin',storeId:'b'})
  assert.deepEqual(entries.map(e => e.refId),[account.openid])
})

test('各岗位均不能代注册会员，既有会员仍可查询，散客不能直接办理权益', async () => {
  const h = setup()
  for (const role of [desk, managerA, {}]) {
    await assert.rejects(h.run('management.register', { name: '吴同学', consent: true }, role), /未知操作/)
    assert.deepEqual(await h.run('management.members', { query: subject.number }, role), [subject])
  }
  assert.deepEqual(await h.db.list('members'), [subject])
  assert.deepEqual(await h.db.list('changes'), [])
  await assert.rejects(h.run('management.adjustBalance', { memberId: 'guestRef', delta: 100, note: '赠送' }), /会员不存在/)
})

test('全店共享余额，充值实收分开登记，本店查询隔离异店明细，重复请求不重复加款', async () => {
  const h = setup()
  const request = { memberId: subject.id, delta: 100000, received: 100000, method: 'cash', note: '现场充值' }
  await h.run('management.adjustBalance', request, { requestId: 'recharge-001' })
  await h.run('management.adjustBalance', request, { requestId: 'recharge-001' })
  const a = await h.run('management.memberDetail', { memberId: subject.id })
  assert.equal(a.member.balance, 100000)
  assert.deepEqual(a.ledger.map(x => x.kind).sort(), ['adjust', 'offline'])
  assert.equal(a.ledger[0].refId, a.changes[0].refId)
  const b = await h.run('management.memberDetail', { memberId: subject.id }, desk)
  assert.equal(b.member.balance, 100000)
  assert.deepEqual([b.changes, b.ledger], [[], []])
  await assert.rejects(h.run('management.adjustBalance', request, desk), /管理员/)
  await assert.rejects(h.run('management.adjustBalance', { ...request, delta: -100001 }), /余额不足/)
  await assert.rejects(h.run('management.adjustBalance', { ...request, method: 'invalid' }), /收款方式/)
  assert.equal((await h.db.list('ledger')).length, 2)
})

test('等级和有效期同时提交，省略一项或不存在的日期均整笔拒绝', async () => {
  const h = setup()
  const request = { memberId: subject.id, levelId: 'silver' }
  await assert.rejects(h.run('management.setMembership', request), /到期日/)
  await assert.rejects(h.run('management.setMembership', { ...request, expiresOn: '2027-02-31' }), /无效/)
  assert.equal((await h.db.get('members', subject.id)).levelId, '')
  const updated = await h.run('management.setMembership', { ...request, expiresOn: '2027-02-01' }, managerA)
  assert.equal(updated.levelId, 'silver')
  assert.equal(updated.expiresOn, '2027-02-01')
  const [record] = await h.db.list('changes')
  assert.deepEqual(record.before, { levelId: '', expiresOn: '' })
  assert.deepEqual(record.after, { levelId: 'silver', expiresOn: '2027-02-01' })
})

test('同一模板两次发放独立生效，超额扣课不能同时延期，重复课时调整与收回只记一次', async () => {
  const h = setup()
  const template = { name: '入门课', totalHours: 0.5, validDays: 3, coachIds: ['coachA'] }
  await assert.rejects(h.run('management.saveCourse', { ...template, coachIds: ['coachB'] }, managerA), /当前门店/)
  const course = await h.run('management.saveCourse', template, managerA)
  const grant = { memberId: subject.id, courseId: course.id, received: 5000, method: 'cash' }
  const one = await h.run('management.grant', grant)
  const two = await h.run('management.grant', grant)
  assert.notEqual(one.id, two.id)
  assert.equal(one.expiresOn, '2026-11-26')
  const adjust = { holdingId: one.id, note: '已核对', deltaHours: -1, expiresOn: '2026-12-30' }
  await assert.rejects(h.run('management.adjustHolding', adjust), /超过/)
  assert.deepEqual(await h.db.get('holdings', one.id), one)
  const req = { ...adjust, deltaHours: 0.5 }
  await h.run('management.adjustHolding', req, { requestId: 'adjust-01' })
  await h.run('management.adjustHolding', req, { requestId: 'adjust-01' })
  assert.equal((await h.db.get('holdings', one.id)).remainingHours, 1)
  assert.deepEqual(await h.db.get('holdings', two.id), two)
  assert.equal((await h.db.list('changes', { business: 'courseAdjust' })).length, 1)
  await assert.rejects(h.run('management.adjustHolding', req, { storeId: 'b' }), /当前门店/)
  const revoke = { holdingId: one.id, note: '已协商收回' }
  await h.run('management.revoke', revoke, { requestId: 'revoke-01' })
  await h.run('management.revoke', revoke, { requestId: 'revoke-01' })
  assert.equal((await h.db.get('holdings', one.id)).remainingHours, 0)
  assert.equal((await h.db.get('holdings', one.id)).revoked, true)
  assert.equal((await h.db.list('changes', { business: 'courseRevoke' })).length, 1)
})

test('人员权限和操作记录均由服务器按角色和归属限制', async () => {
  const h = setup()
  await h.run('management.saveDesk', { name: '前台乙', openid: 'employeeB' }, { storeId: 'b' })
  await assert.rejects(h.run('management.saveStaff', { name: '前台乙', role: 'manager', openid: 'employeeB' }, managerA), /本店前台/)
  await assert.rejects(h.run('management.saveStaff', { name: '前台甲', role: 'merchant', openid: 'employeeA' }, managerA), /本店前台/)
  await assert.rejects(h.run('management.saveRules', {}, managerA), /商户管理员/)
  await assert.rejects(h.run('management.audit', { allStores: true }, managerA), /商户管理员/)
  await assert.rejects(h.run('management.audit', {}, desk), /管理员/)
  const logs = await h.run('management.audit', { allStores: true, day: '2026-11-24' })
  assert.deepEqual(logs.map(row => row.action), ['management.saveDesk'])
  await assert.rejects(h.run('management.audit', {}, {storeId:'b'}), /前往商户管理/)
  await assert.rejects(h.run('management.audit', {}, managerA), /商户管理员/)
  const cfg = await h.run('management.config', {}, desk)
  assert.deepEqual(cfg.staff, [])
  assert.deepEqual(cfg.coaches.map(x => x.id), ['coachB'])
})

test('商户操作日志按功能归类，按实际目标门店展示，仅商户管理员可读', async () => {
  const h = setup()
  const day = { day: '2026-11-24' }
  await h.run('management.saveRules', {advanceDays:7, cancelHours:{booking:2, group:2, open:2, event:24}})
  await h.run('management.saveStore', {id:'b', name:'B店'})
  await h.run('management.disableStore', {}, {storeId:'b'})
  await h.run('management.enableStore', {}, {storeId:'b'})
  await h.run('management.saveStaff', {openid:'new-owner', role:'merchant', name:'新管理员'})
  await h.run('management.saveStaff', {openid:'desk-a', role:'desk', name:'A店前台', storeOnly:true})
  await h.run('management.saveDesk', {openid:'desk-b', name:'B店前台'}, {storeId:'b'})
  await h.run('management.adjustBalance', {memberId:'member', delta:100, note:'余额调整'})
  const logs = await h.run('management.merchantAudit', day)
  const merchantLogs = await h.run('management.merchantAudit', {...day, merchantOnly:true})
  assert.deepEqual(Object.fromEntries(merchantLogs.map(row => [row.action, row.storeId])), {
    'management.saveRules':'', 'management.saveStore':'b', 'management.disableStore':'b',
    'management.enableStore':'b', 'management.saveAdmin':''
  })
  assert.equal(merchantLogs.length, 5)
  assert.equal(logs.length, 8)
  assert.deepEqual(logs.filter(row => row.scope === 'store').map(row => row.action).sort(),
    ['management.adjustBalance', 'management.saveDesk', 'management.saveDesk'])
  assert.deepEqual(await h.run('management.merchantAudit', {...day, targetStoreId:'b'}), logs.filter(row => row.storeId === 'b'))
  assert.deepEqual(await h.run('management.merchantAudit', day, {storeId:'b'}), logs)
  assert.deepEqual(await h.run('management.audit', {...day, allStores:true}), logs)
  assert.deepEqual(await h.run('management.merchantAudit', {day:'2026-11-25'}), [])
  for (const employee of [desk, managerA]) {
    await assert.rejects(h.run('management.merchantAudit', day, employee), /商户管理员/)
  }
})

test('合并历史日志兼容旧授权和缺失快照，按筛选范围分页', async () => {
  const h = setup()
  const day = {day:'2026-11-24'}
  const save = (id, action, time) => h.db.put('audit', id, {...day, createdAt:time, storeId:'a', action})
  for (let i = 1; i <= 51; i++) {
    await save('rule-' + i, 'management.saveLevel', i * 2)
    await save('refund-' + i, 'booking.refund', i * 2 + 1)
  }
  for (const [id, role] of [['legacy-admin','manager'],['legacy-desk','desk'],['unknown','']]) {
    await save(id, 'management.saveStaff', 104)
    if (role) await h.db.put('requests', id, {result:{role, storeId:'b'}})
  }
  const first = await h.run('management.merchantAudit', day)
  const second = await h.run('management.merchantAudit', {...day, afterId:first.at(-1).id})
  const last = await h.run('management.merchantAudit', {...day, afterId:second.at(-1).id})
  assert.deepEqual([first.length, second.length, last.length], [50, 50, 5])
  const rows = first.concat(second, last)
  assert.equal(new Set(rows.map(row => row.id)).size, 105)
  assert.deepEqual(rows.slice(0,3).map(row => row.action).sort(),
    ['management.saveAdmin','management.saveDesk','management.saveStaff'])
  const p = {...day, merchantOnly:true}
  const merchant = await h.run('management.merchantAudit', p)
  const more = await h.run('management.merchantAudit', {...p, afterId:merchant.at(-1).id})
  assert.deepEqual(merchant.concat(more), rows.filter(row => row.scope === 'merchant'))
  await assert.rejects(h.run('management.merchantAudit', {...p, afterId:'refund-50'}), /日志位置/)
})

test('商户管理员指定门店分页查询，同日其他门店的记录仅在全部记录中出现', async () => {
  const h = setup()
  for (let n = 0; n < 60; n++) {
    const id = 'record-' + String(n).padStart(2, '0')
    await h.db.put('audit', id, { day: '2026-11-24', createdAt: now, storeId: n % 8 === 0 ? 'b' : 'a', action: 'management.grant' })
  }
  const p = { day: '2026-11-24', targetStoreId:'a' }
  const first = await h.run('management.merchantAudit', p)
  const second = await h.run('management.merchantAudit', { ...p, afterId: first.at(-1).id })
  assert.equal(first.length, 50)
  assert.equal(second.length, 2)
  assert.equal(new Set(first.concat(second).map(x => x.id)).size, 52)
  assert.ok(first.concat(second).every(x => x.storeId === 'a'))
})
