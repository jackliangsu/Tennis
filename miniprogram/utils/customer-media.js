// Album and image-preview APIs accept local paths. Resolve CloudBase file IDs first.
async function localImage(src) {
  if (!src.startsWith('cloud://')) return src
  const file = await wx.cloud.downloadFile({fileID:src})
  return file.tempFilePath
}

async function preview(src) {
  if (!src) return
  try {
    wx.previewImage({urls:[await localImage(src)],fail:() => wx.showToast({title:'图片打开失败',icon:'none'})})
  } catch (_) {
    wx.showToast({title:'图片下载失败，请重试',icon:'none'})
  }
}

async function saveImage(src) {
  if (!src) return
  try {
    const filePath = await localImage(src)
    wx.saveImageToPhotosAlbum({filePath,success:() => wx.showToast({title:'已保存到相册'}),
      fail:err => wx.showModal({title:'未能保存图片',content:/auth deny|authorize:fail/.test(err.errMsg || '')
        ? '请在小程序设置中允许保存到相册后重试。' : '请检查相册权限后重试。',showCancel:false})})
  } catch (_) {
    wx.showToast({title:'图片下载失败，请重试',icon:'none'})
  }
}

module.exports = {preview,saveImage}
