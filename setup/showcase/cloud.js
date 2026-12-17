'use strict'

const fs = require('node:fs')
const path = require('node:path')
const {spawn} = require('node:child_process')
const os = require('node:os')
const {isDeepStrictEqual} = require('node:util')
const {collections} = require('../init-db')
const {envId:env} = require('../../miniprogram/config')
const {appid} = require('../../project.config.json')
if (!env || !appid) throw new Error('请先明确配置演示环境 ID 和小程序 AppID')
const names = collections.map(c => c.name.slice('tennis_'.length))
const read = file => JSON.parse(fs.readFileSync(file,'utf8'))

async function cli(tool,args) {
  // WeChat DevTools can exit before large JSON responses have flushed to a pipe.
  const folder = fs.mkdtempSync(path.join(os.tmpdir(),'tennis-wx-'))
  const file = path.join(folder,'result')
  const fd = fs.openSync(file,'wx',0o600)
  let reply
  try {
    const code = await new Promise((resolve,reject) => {
      const context = tool === 'polling_task_result' ? [] : ['--appid',appid,'--env',env]
      const child = spawn('wechatide',['-c','codex',tool,...context,...args],{stdio:['ignore',fd,'ignore'],timeout:120000})
      child.once('error',reject)
      child.once('close',resolve)
    })
    const output = fs.readFileSync(file,'utf8')
    if (!output.includes('{')) throw new Error(tool+' 未返回结果：'+code)
    reply = JSON.parse(output.slice(output.indexOf('{')))
  } finally {
    fs.closeSync(fd)
    fs.unlinkSync(file)
    fs.rmdirSync(folder)
  }
  if (!reply.ok || !reply.result?.success) throw new Error(tool+'：'+(reply.error?.message || reply.result?.message || reply.message || '执行失败'))
  return reply.result
}

async function rows(name,query={}) {
  const result = []
  for (;;) {
    const page = await cli('cloud_db_read_doc',['--collection-name','tennis_'+name,'--query',JSON.stringify(query),'--sort','[{"key":"_id","direction":1}]','--limit','100','--offset',String(result.length)])
    if (!Array.isArray(page.data) || !Number.isSafeInteger(page.total)) throw new Error(name+' 数据读取失败')
    result.push(...page.data)
    if(result.length === page.total) return result
    if(!page.data.length || result.length > page.total) throw new Error(name+' 分页期间数据有变动')
  }
}

async function snapshot() {
  const before = await rows('meta',{_id:'operations'})
  const data = {}
  // Keep a small number of concurrent read requests to the developer tools.
  for (let i=0;i<names.length;i+=3) {
    await Promise.all(names.slice(i,i+3).map(async name => {data[name]=await rows(name)}))
  }
  const after = await rows('meta',{_id:'operations'})
  if (!isDeepStrictEqual(before,after)) throw new Error('备份期间有业务写入，请重试')
  return {env,appid,capturedAt:new Date().toISOString(),data}
}

function writeNew(file,data) {
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700})
  fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n',{flag:'wx',mode:0o600})
}

if (require.main === module) (async () => {
  const [op,file]=process.argv.slice(2)
  if (op !== 'backup' || !file) throw new Error('用法：node setup/showcase/cloud.js backup 备份文件')
  const snap=await snapshot()
  writeNew(file,snap)
  console.log('已备份',file,Object.fromEntries(names.map(name=>[name,snap.data[name].length])))
  console.log('各岗位账号归属',snap.data.staff.map(s=>[s.role,s.storeId,s.enabled!==false]))
})().catch(error=>{console.error(error.message);process.exitCode=1})
module.exports={env,appid,names,cli,rows,snapshot,writeNew,read}
