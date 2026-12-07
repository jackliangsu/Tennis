'use strict'

const {buildCatalog} = require('./catalog')
const {buildBusiness} = require('./business')
const {chinaDay} = require('../../cloudfunctions/ops/service')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const stores = ['ace-riverside','ace-park']
const slots = ['hero','action','guide','qr', ...Array.from({length:8}, (_, i) => 'coach'+(i+1))]

function slotsFor(store) {
  return store === 'ace-park' ? [...slots,'kv-opening','kv-coaches','kv-rally'] : slots
}

function assets() {
  const result=[]
  for (const store of stores) for (const slot of slotsFor(store)) {
    const ext=slot === 'qr' ? 'png' : 'jpg'
    const file=path.join(__dirname,'assets',store+'-'+slot+'.'+ext)
    const hash=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    result.push({store,slot,file,hash,cloudPath:'home-content/'+store+'/'+slot+'-'+hash.slice(0,14)+'.'+ext})
  }
  return result
}

async function build(images, now=Date.now()) {
  const date=chinaDay(now)
  const catalog=buildCatalog({date,images,now})
  const examples=[
    ['staff-river-manager','许澄','manager',stores[0],true],['staff-river-desk','宋晴','desk',stores[0],true],
    ['staff-park-manager','陆青','manager',stores[1],true],['staff-park-desk','方遥','desk',stores[1],true],
    ['staff-river-seasonal','周沐','desk',stores[0],false],['staff-ace-operations','任嘉禾','merchant','',false]
  ]
  for (const [id,name,role,storeId,enabled] of examples) {
    catalog.push({collection:'staff',id,value:{storeId,name,role,enabled}})
  }
  for (const row of catalog.filter(d=>d.collection==='stores')) row.value.showcase=true
  const operations=await buildBusiness({today:date,now,catalog})
  const docs=new Map()
  function put({collection,id,value}, replaceMember=false) {
    const key=collection+'/'+id
    if(docs.has(key) && !(replaceMember && collection === 'members')) throw new Error('重复的演示记录 '+key)
    const {_id:unused,id:bodyId,...fields}=value
    docs.set(key,{collection,id,value:fields})
  }
  for(const row of catalog) put(row)
  for(const row of operations) put(row,true)
  const coachId='ace-park-coach2'
  docs.get('coaches/'+coachId).value.enabled=false
  const dayStart=Date.parse(date+'T00:00:00+08:00')
  const event=(id,action,scope,storeId,refId,hour,actorId,actorName)=>{
    put({collection:'audit',id:'showcase-'+id,value:{scope,storeId,refId,action,day:date,createdAt:Math.min(now,dayStart+hour*3600000),actorId,actorName}})
  }
  // Synthetic staff IDs cannot match a real WeChat OpenID.
  for (const [i,storeId] of stores.entries()) {
    const manager=examples[i*2]
    event('home-'+i,'home.save','store',storeId,storeId+'-story1',9,manager[0],manager[1])
    event('store-'+i,'management.saveStore','merchant',storeId,storeId,8.5,'staff-ace-operations','任嘉禾')
    event('grant-'+i,'management.saveAdmin','merchant',storeId,manager[0],8.75,'staff-ace-operations','任嘉禾')
  }
  event('coach-off','management.disableCoach','store',stores[1],coachId,17.2,'staff-park-manager','陆青')
  return {date,now,historyDays:30,coachesPerStore:8,rows:[...docs.values()]}
}
module.exports={assets,build,stores,slots,slotsFor}
