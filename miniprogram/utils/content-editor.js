const api = require('./api')

const chooseFile = (fn,options) => new Promise((resolve,reject) => fn({...options,success:resolve,fail:reject}))
const cancelled = err => /cancel/i.test(err.errMsg || '')

async function pickImage({originalOnly = false} = {}) {
  // Desktop WeChat also supports selecting images from conversations.
  if (wx.chooseImage) {
    try {
      const sizeType = originalOnly ? ['original'] : ['compressed','original']
      const r = await chooseFile(wx.chooseImage,{count:1,sizeType,sourceType:['album','camera']})
      return r.tempFilePaths[0]
    } catch (err) { if (cancelled(err) || !wx.chooseMessageFile) throw err }
  }
  const r = await chooseFile(wx.chooseMessageFile,{count:1,type:'image'})
  return r.tempFiles[0].path
}

function editableBlocks(blocks = []) {
  return blocks.map(block => ({...block,uiKey:api.id()}))
}

async function uploadImage(path,storeId,cache) {
  if (!path || path.startsWith('cloud://')) return path || ''
  if (!cache.has(path)) {
    const suffix = (path.match(/\.(png|jpe?g|gif|webp|bmp)$/i) || [null,'jpg'])[1].toLowerCase()
    const cloudPath = 'home-content/'+encodeURIComponent(storeId)+'/'+api.id()+'.'+suffix
    const result = await wx.cloud.uploadFile({cloudPath,filePath:path})
    if (!result.fileID) throw new Error('图片上传失败，请重试')
    cache.set(path,result.fileID)
  }
  return cache.get(path)
}

async function uploadBlocks(blocks,storeId,cache) {
  const result = []
  for (const {type,value} of blocks) {
    result.push({type,value:type === 'image' ? await uploadImage(value,storeId,cache) : value})
  }
  return result
}

const editor = {
  input(e) { this.edit({[e.currentTarget.dataset.path]:e.detail.value}) },
  clearPicture(e) { this.edit({[e.currentTarget.dataset.path]:''}) },
  addBlock(e) {
    const block = {uiKey:api.id(),type:e.currentTarget.dataset.type,value:''}
    this.edit({'form.blocks':[...this.data.form.blocks,block]})
  },
  rearrange(e) {
    const {list,i,action} = e.currentTarget.dataset
    const rows = this.data.form[list].slice()
    const index = Number(i)
    if (action === 'remove') rows.splice(index,1)
    else {
      const to = index + (action === 'up' ? -1 : 1)
      if (to < 0 || to >= rows.length) return
      rows.splice(to,0,rows.splice(index,1)[0])
    }
    this.edit({['form.'+list]:rows})
  }
}

module.exports = {editor, editableBlocks, pickImage, cancelled, uploadImage, uploadBlocks}
