const test = require('node:test')
const assert = require('node:assert/strict')
const {makeHarness} = require('./support')
const {createService} = require('../cloudfunctions/ops/service')
const {recordKey} = require('../cloudfunctions/ops/content')
const definitions = require('../cloudfunctions/ops/skin-presets.json')
const presets = definitions.map(skin => ({...skin,home:{...skin.home,shortcutsStyle:'outline'}}))

const spec = {schemaVersion:1,name:'滨江雾蓝',base:'australian-open'}
const code = overrides => JSON.stringify({...spec,...overrides})
const manager = {id:'mgr',name:'门店管理员',role:'manager',storeId:'a'}
const clerk = {id:'front',name:'前台',role:'desk',storeId:'a'}

test('旧门店默认使用澳网，四种皮肤的库、公开主题与首页协议一致',async () => {
  const h = makeHarness()
  const {skins,active} = await h.run('skin.list')
  assert.deepEqual(skins.map(s => s.id),['australian-open','roland-garros','wimbledon','us-open'])
  assert.ok(skins.every(skin => skin.home.shortcutsStyle === 'outline'))
  assert.deepEqual(active,{skinId:'australian-open',version:0})
  const dispatch = createService(h.storage)
  const theme = await dispatch('visitor',{action:'customer.theme',storeId:'a'})
  assert.deepEqual(theme,{skin:skins[0],version:0})
  assert.deepEqual((await dispatch('visitor',{action:'customer.home',payload:{preferredStoreId:'a'}})).theme,theme)
  assert.deepEqual(await h.db.list('settings'),[])
  for (const skin of skins) {
    const {skin:preview} = await h.run('skin.preview',{code:code({base:skin.id})})
    assert.deepEqual(preview.home,skin.home)
    assert.deepEqual(preview.tokens,skin.tokens)
  }
})

test('历史皮肤和新草稿都展示四个描边入口，保留原始定义及门店发布版本',async () => {
  const h = makeHarness()
  for (const style of ['primary-first','band']) {
    const storeId = 'store-' + style
    const input = {code:code({base:'us-open',home:{shortcutsStyle:style}})}
    const preview = await h.run('skin.preview',input,{storeId})
    assert.equal(preview.skin.home.shortcutsStyle,'outline')
    const imported = await h.run('skin.import',input,{storeId})
    assert.deepEqual(imported,preview)
    const {id} = imported.skin
    const stored = await h.db.get('settings',id)
    assert.equal(stored.skin.home.shortcutsStyle,style)
    await h.run('skin.apply',{skinId:id,version:0},{storeId})
    const expected = {skin:preview.skin,version:1}
    assert.deepEqual(await h.run('customer.theme',{},{storeId}),expected)
    assert.deepEqual((await h.run('customer.home',{preferredStoreId:storeId},{storeId})).theme,expected)
    const library = await h.run('skin.list',{},{storeId})
    assert.deepEqual(library.active,{skinId:id,version:1})
    assert.deepEqual(library.skins.find(skin => skin.id === id),preview.skin)
    assert.deepEqual(await h.run('skin.import',input,{storeId}),imported)
    assert.deepEqual(await h.db.get('settings',id),stored)
  }
})

test('预览不会保存，导入按字段规范化去重，同名不同内容保留独立不可变修订',async () => {
  const h = makeHarness()
  const source = code({tokens:{primary:'#31597a',radius:0},home:{shortcutsStyle:'outline'}})
  const preview = await h.run('skin.preview',{code:source})
  assert.equal(preview.skin.tokens.primary,'#31597A')
  assert.equal(preview.skin.tokens.radius,0)
  assert.equal(preview.skin.tokens.header,presets[0].tokens.header)
  assert.deepEqual(await h.db.list('settings'),[])
  assert.deepEqual(await h.run('skin.import',{code:source},{requestId:'import-0001'}),preview)
  assert.deepEqual(await h.run('skin.import',{code:source},{requestId:'import-0001'}),preview)
  assert.equal((await h.db.list('audit')).length,1)
  const equivalent = JSON.stringify({home:{shortcutsStyle:'outline'},tokens:{radius:0,primary:'#31597A'},name:'  滨江雾蓝  ',schemaVersion:1})
  assert.deepEqual(await h.run('skin.import',{code:equivalent}),preview)
  const second = {code:code({tokens:{primary:'#46576A'}})}
  await assert.rejects(h.run('skin.import',second,{requestId:'import-0001'}),/请求编号/)
  const [v2,duplicate] = await Promise.all([h.run('skin.import',second),h.run('skin.import',second)])
  assert.deepEqual(v2,duplicate)
  assert.equal(v2.skin.revision,2)
  assert.notEqual(v2.skin.id,preview.skin.id)
  assert.deepEqual(await h.run('skin.import',{code:source}),preview)
  const list = await h.run('skin.list',{}, {storeId:'b'})
  assert.deepEqual(list.skins.slice(4),[v2.skin,preview.skin])
  assert.deepEqual(list.active,{skinId:'australian-open',version:0})
  const log = (await h.db.list('audit',{action:'skin.import'}))[0]
  assert.equal(log.scope,'merchant')
  assert.equal(log.storeId,'')
  assert.equal(log.refId,preview.skin.id)
  assert.equal(log.revision,1)
})

test('只有商户可导入，前台不可管理，管理员只可应用到授权门店',async () => {
  const h = makeHarness({stores:[{id:'b',enabled:true}]})
  const payload = {code:code({})}
  for (const action of ['skin.preview','skin.import']) {
    await assert.rejects(h.run(action,payload,{actor:manager}),/商户管理员权限/)
  }
  for (const action of ['skin.list','skin.apply']) {
    await assert.rejects(h.run(action,{skinId:'wimbledon',version:0},{actor:clerk}),/管理员权限/)
  }
  await assert.rejects(h.run('skin.apply',{skinId:'wimbledon',version:0},{actor:manager,storeId:'b'}),/没有此门店的权限/)
  const dispatch = createService(h.storage)
  await assert.rejects(dispatch('visitor',{action:'skin.list',storeId:'a'}),/员工权限/)
  await assert.rejects(dispatch('visitor',{action:'customer.theme',storeId:'missing'}),/停用或不存在/)
  await h.db.put('stores','b',{enabled:false})
  await assert.rejects(dispatch('visitor',{action:'customer.theme',storeId:'b'}),/停用或不存在/)
  assert.deepEqual((await h.run('skin.list',{},{actor:manager})).skins,presets)
})

test('发布核对门店版本，事务保护并发、重复提交及回退，公开接口仅暴露当前皮肤',async () => {
  const h = makeHarness({stores:[{id:'b',enabled:true}]})
  const {skin:v1} = await h.run('skin.import',{code:code({})})
  const {skin:v2} = await h.run('skin.import',{code:code({tokens:{primary:'#31597A'}})})
  const apply = (skinId,version,requestId) => h.run('skin.apply',{skinId,version},{actor:manager,requestId})
  assert.deepEqual(await apply('australian-open',0),{skinId:'australian-open',version:0})
  const first = await apply(v1.id,0,'publish-0001')
  assert.deepEqual(first,{skinId:v1.id,version:1})
  assert.deepEqual(await apply(v1.id,0,'publish-0001'),first)
  await assert.rejects(apply(v2.id,0),/其他管理员更新/)
  await assert.rejects(apply('rules',1),/请选择已导入/)
  await assert.rejects(apply(v2.id,'1'),/发布版本/)
  const competing = await Promise.allSettled([apply(v2.id,1),apply('wimbledon',1)])
  assert.deepEqual(competing.map(x => x.status),['fulfilled','rejected'])
  assert.match(competing[1].reason.message,/其他管理员更新/)
  assert.deepEqual((await h.run('customer.theme')),{skin:v2,version:2})
  assert.deepEqual(await apply(v1.id,2),{skinId:v1.id,version:3})
  assert.deepEqual((await h.run('customer.home',{preferredStoreId:'a'})).theme,{skin:v1,version:3})
  assert.deepEqual((await h.run('customer.home',{preferredStoreId:'b'})).theme,{skin:presets[0],version:0})
  assert.deepEqual((await h.run('skin.list',{}, {storeId:'b'})).active,{skinId:'australian-open',version:0})
  const log = (await h.db.list('audit',{action:'skin.apply'})).find(r => r.version === 3)
  assert.deepEqual([log.storeId,log.scope,log.actorId,log.previousSkinId,log.refId],['a','store','mgr',v2.id,v1.id])
  await h.db.remove('settings',v1.id)
  assert.deepEqual(await h.run('customer.theme'),{skin:presets[0],version:3})
})

test('拒绝超限、非法字段、脚本样式及无效模块，导入失败不修改皮肤、门店或审计',async () => {
  const h = makeHarness()
  const malformed = [
    '', 'null','[]','42','{bad json',code({schemaVersion:2}),code({name:'  '}),code({name:'a\nb'}),
    code({base:''}),code({css:'body{}'}),code({style:'x'}),code({tokens:null}),code({tokens:[]}),
    code({tokens:{primary:'#FFF'}}),code({tokens:{text:'url(https://example.invalid/image)'}}),
    code({tokens:{radius:-2}}),code({tokens:{radius:25}}),code({tokens:{radius:0.5}}),
    code({tokens:{headingFont:'url(x)'}}),code({home:{script:'alert(1)'}}),
    code({home:{decoration:'custom'}}),code({home:{sectionOrder:[]}}),
    code({home:{sectionOrder:['upcoming',...presets[0].home.sectionOrder.slice(1)]}}),
    '{"schemaVersion":1,"name":"a","home":{"__proto__":{"x":1}}}',code({name:'界'.repeat(6000)})
  ]
  for (const value of malformed) {
    for (const action of ['skin.preview','skin.import']) await assert.rejects(h.run(action,{code:value}),error => /^[\u3400-\u9fff]/u.test(error.message))
  }
  assert.deepEqual(await h.db.list('settings'),[])
  assert.deepEqual(await h.db.list('audit'),[])
  assert.equal(await h.db.get('settings',recordKey('a','activeSkin')),null)
})

test('首页皮肤读取失败时保留营业内容，业务数据的读取错误仍然返回',async () => {
  const h = makeHarness()
  const {skin} = await h.run('skin.import',{code:code({})})
  await h.run('skin.apply',{skinId:skin.id,version:0})
  const guideKey = recordKey('a','guide')
  await h.db.put('settings',guideKey,{value:{hours:'08:00–22:00'}})
  const get = h.db.get
  let failingId
  h.db.get = async (collection,id) => {
    if (collection === 'settings' && id === failingId) throw new Error('读取失败：' + id)
    return get(collection,id)
  }
  for (const key of [recordKey('a','activeSkin'),skin.id]) {
    failingId = key
    const home = await h.run('customer.home',{preferredStoreId:'a'})
    assert.equal(home.theme,null)
    assert.equal(home.store.id,'a')
    assert.deepEqual(home.content.guide,{hours:'08:00–22:00'})
    await assert.rejects(h.run('customer.theme'),/读取失败/)
  }
  failingId = guideKey
  await assert.rejects(h.run('customer.home',{preferredStoreId:'a'}),/读取失败/)
})

test('云端皮肤库跨页只查询 settings 主键范围，在现有集合中排除其他设置和客户端文档',async () => {
  const {cloudStorage} = require('../cloudfunctions/ops/storage')
  const h = makeHarness()
  const records = Array.from({length:104},(_,i) => {
    const id = 'skin_' + i.toString(16).padStart(27,'0')
    return {_id:id,kind:'skinDefinition',skin:{...presets[0],id,revision:i+1},createdAt:i}
  })
  const visible = records.slice().reverse().map(row => row.skin.id)
  const hiddenId = records[99].skin.id
  records[99]._openid = 'untrusted-client'
  records.unshift({_id:'home_other',kind:'skinDefinition',skin:{id:'foreign-home'}})
  records.push({_id:'skin_non_definition',kind:'unrelated'},{_id:'zz_after',kind:'skinDefinition',skin:{id:'foreign-zz'}})
  let requests = 0
  const lower = predicate => ({and:upper => id => predicate(id) && upper(id)})
  const reader = cloudStorage({
    command:{gte:start => lower(id => id >= start),gt:start => lower(id => id > start),lt:end => id => id < end},
    collection(name) {
      assert.equal(name,'tennis_settings')
      return {where(condition) {
        assert.deepEqual(Object.keys(condition),['_id'])
        const matches = records.filter(row => condition._id(row._id))
        assert.ok(matches.every(row => row._id.startsWith('skin_')))
        return {orderBy(key,direction) {
          assert.deepEqual([key,direction],['_id','asc'])
          return {limit(size) {
            assert.equal(size,100)
            return {async get() { requests++; return {data:matches.slice(0,size)} }}
          }}
        }}
      }}
    }
  }).db
  h.db.list = reader.list
  const result = await h.run('skin.list')
  assert.equal(requests,2)
  assert.deepEqual(result.skins.slice(4).map(skin => skin.id),visible.filter(id => id !== hiddenId))
})
