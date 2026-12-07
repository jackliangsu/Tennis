const settings = tab => '/pages/management/index?section=settings&tab=' + tab
const merchantPage = tab => '/pages/management/index?section=merchant&tab=' + tab
const merchantItems = [
  {id:'store', title:'门店管理', url:merchantPage('store')},
  {id:'merchantProfile', title:'商户资料', url:merchantPage('merchantProfile')},
  {id:'rules', title:'商户规则', url:merchantPage('rules')},
  {id:'people', title:'管理授权', url:merchantPage('people')},
  {id:'skins', title:'皮肤库', url:'/pages/skins/index?mode=library'},
  {id:'merchantReport', title:'经营日报', url:'/pages/report/index?section=merchant'},
  {id:'merchantAudit', title:'操作日志', url:merchantPage('merchantAudit')}
]
const groups = [
  {id:'daily', title:'日常运营', items:[
    {id:'dashboard', title:'门店概览', url:'/pages/dashboard/index'},
    {id:'calendar', title:'场地预定', url:'/pages/calendar/index'},
    {id:'activities', title:'活动场次', url:'/pages/activities/index?section=activities'},
    {id:'trials', title:'体验课', url:'/pages/activities/index?section=trial'},
    {id:'orders', title:'订单管理', url:'/pages/orders/index'},
    {id:'closures', title:'临时停场', url:'/pages/closures/index'}
  ]},
  {id:'members', title:'会员服务', items:[
    {id:'members', title:'会员档案', url:'/pages/management/index?section=members'}
  ]},
  {id:'reports', title:'门店日报', items:[
    {id:'report', title:'门店日报', url:'/pages/report/index'}
  ]},
  {id:'settings', title:'门店设置', items:[
    {id:'homeSettings', title:'首页运营', url:'/pages/home-settings/index'},
    {id:'storeSkin', title:'门店皮肤', url:'/pages/skins/index?mode=store'},
    {id:'courts', title:'场地管理', url:'/pages/courts/index'},
    {id:'coaches', title:'教练管理', url:settings('coaches')},
    {id:'courses', title:'课程管理', url:settings('courses')},
    {id:'staff', title:'门店前台', url:settings('staff')},
    {id:'ruleView', title:'规则查看', url:settings('ruleView')}
  ]},
  {id:'merchant', title:'商户管理', items:merchantItems}
]

function groupsForRole(role) {
  if (role === 'merchant') return groups
  if (role === 'manager') return groups.filter(group => group.id !== 'merchant')
  if (role === 'desk') return groups.filter(group => group.id === 'daily' || group.id === 'members')
  return []
}

module.exports = {groupsForRole, isMerchantTab:tab => merchantItems.some(item => item.id === tab)}
