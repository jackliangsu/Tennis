'use strict'

const {createHash} = require('crypto')

const ensure = (ok, message) => { if (!ok) throw new Error(message) }

function text(value, label, max = 500, required = false) {
  const result = value == null ? '' : value
  ensure(typeof result === 'string' && result.length <= max, label + '格式或长度有误')
  ensure(!required || result.trim(), '请填写' + label)
  return result.trim()
}

function recordKey(storeId, section, id = '') {
  // The settings collection already has server-only access. Keep the global rules and each store's content independent.
  return 'home_' + createHash('sha256').update(JSON.stringify([storeId,section,id])).digest('hex').slice(0,27)
}

function list(value, label) {
  ensure(Array.isArray(value), '请核对' + label)
  return value
}

function image(ctx, value, required = false) {
  const id = text(value,'图片',600,required)
  if (id) {
    const match = /^cloud:\/\/[^/]+\/home-content\/([^/]+)\/[\w-]+\.(?:png|jpe?g|gif|webp|bmp)$/i.exec(id)
    ensure(match && match[1] === encodeURIComponent(ctx.storeId), '请重新上传本店图片')
  }
  return id
}

function contentBlocks(ctx, value) {
  return list(value,'图文段落').map(block => {
    ensure(block && (block.type === 'text' || block.type === 'image'),'正文段落类型无效')
    return {type:block.type,value:block.type === 'image' ? image(ctx,block.value,true) : text(block.value,'段落文字',12000,true)}
  })
}

module.exports = {recordKey,text,list,image,contentBlocks}
