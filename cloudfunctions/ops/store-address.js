function requireStoreAddress(value) {
  const address = typeof value === 'string' ? value.trim() : ''
  if (!address) throw new Error('请填写门店地址')
  if (address.length > 200) throw new Error('门店地址不能超过 200 个字符')
  return address
}

function navigationPoint(value) {
  if (!value) return null
  const {latitude, longitude} = value
  if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180 || (latitude === 0 && longitude === 0)) return null
  return {latitude, longitude}
}

module.exports = { requireStoreAddress, navigationPoint }
