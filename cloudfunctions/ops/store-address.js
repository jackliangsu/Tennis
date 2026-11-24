function requireStoreAddress(value) {
  const address = typeof value === 'string' ? value.trim() : ''
  if (!address) throw new Error('请填写门店地址')
  if (address.length > 200) throw new Error('门店地址不能超过 200 个字符')
  return address
}

module.exports = { requireStoreAddress }
