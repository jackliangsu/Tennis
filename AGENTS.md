# Tennis 项目目录

在微信开发者工具中导入 `Tennis/` 根目录。`project.config.json` 将 `miniprogram/` 指定为小程序源码目录，将 `cloudfunctions/` 指定为云函数目录。顾客从场馆首页进入，教练从个人中心进入「我的教学」，员工从个人中心进入手机或电脑宽屏工作台。小程序服务端统一部署为 `ops` 云函数，函数内部按业务分文件维护。

## 目录树

```text
Tennis/
├── AGENTS.md                    仓库结构与文件归属
├── PRD.md                       产品需求、角色权限、业务规则与验收标准
├── README.md                    工程导入、云部署、演示与验收操作说明
├── project.config.json          微信开发者工具工程配置
├── miniprogram/
│   ├── app.js                   小程序启动与云环境初始化
│   ├── app.json                 页面注册、首页及全局组件配置
│   ├── app.wxss                 全局样式
│   ├── config.js                云环境标识与商户名称
│   ├── sitemap.json             小程序页面索引配置
│   ├── pages/
│   │   ├── customer-home/       顾客首页、选店、到店指南与门店客服微信
│   │   ├── customer-content/    文章、教练介绍与服务商名片
│   │   ├── customer-profile/    微信注册、个人权益和员工入口
│   │   ├── customer-booking/    自助选场和核价
│   │   ├── customer-activities/ 场次列表、详情和报名
│   │   ├── customer-orders/     本人订单、支付与取消
│   │   ├── customer-teaching/   教练日程、排课和到课登记
│   │   ├── dashboard/           员工入口与门店概览
│   │   ├── calendar/            场地预定及按日历选择场地和时段
│   │   ├── checkout/            前台代订时关联顾客、核价与确认收款
│   │   ├── activities/          活动场次、代报名与体验课
│   │   ├── orders/              订单查询、取消与退款登记
│   │   ├── closures/            临时停场与解除停场
│   │   ├── report/              门店日报与商户经营日报
│   │   ├── courts/              场地管理与价格设置
│   │   ├── skins/               共享皮肤库、门店皮肤与顾客首页预览入口
│   │   ├── home-settings/       首页运营内容配置
│   │   └── management/          会员服务、教练与课程管理、员工授权及商户管理等共用页面
│   ├── components/
│   │   └── ops-shell/           工作台页头、门店切换及手机和宽屏导航
│   ├── templates/               页面共用的 WXML 模板与配套样式，如图文编辑器
│   ├── utils/                   云函数调用、员工会话、导航、时段选择和图文编辑工具
│   └── assets/                  随小程序打包的门店与导航图标
├── cloudfunctions/
│   └── ops/
│       ├── index.js             云函数入口，读取微信身份并调用服务分发逻辑
│       ├── service.js           按 action 分发，校验岗位和门店权限，处理重复提交
│       ├── storage.js           云数据库读写、事务提交与并发冲突重试
│       ├── system.js            首位管理员绑定与双门店体验资料初始化
│       ├── booking.js           场地定价与占用、订场、取消退款及日报溯源
│       ├── activities.js        活动场次、报名及体验课业务
│       ├── management.js        会员权益、教练课程、门店、员工授权及日志查询
│       ├── customer-account.js   微信身份、注册与个人权益
│       ├── customer-home.js      门店公开内容与跳转目标
│       ├── customer-commerce.js  顾客报价、锁定、支付与取消
│       ├── customer-teaching.js  本人教学授权、排课与到课登记
│       ├── wechat-pay.js         云支付下单、查单、原路退款和超时核对
│       ├── config.json          云函数定时触发器
│       ├── dashboard.js         门店概览统计
│       ├── home-settings.js     首页运营内容读写及轮播跳转目标校验
│       ├── coaches.js           门店教练档案识别与跨店排期身份匹配
│       ├── skins.js             皮肤导入校验、版本与按店发布
│       ├── skin-presets.json    四套内置皮肤的配色与首页布局
│       ├── content.js           图片及图文内容校验
│       ├── audit.js             操作日志归属与范围
│       ├── payment-methods.js   收款方式分类
│       ├── store-address.js     门店地址处理
│       ├── package.json         云函数运行依赖
│       └── package-lock.json    云函数依赖锁文件
├── setup/
│   ├── init-db.js               云数据库集合、访问权限与索引初始化
│   ├── package.json             初始化工具依赖
│   ├── package-lock.json        初始化工具依赖锁文件
│   └── showcase/
│       ├── catalog.js           演示门店、教练、课程和首页等基础资料
│       ├── business.js          按业务规则生成演示排期、订单和账务
│       ├── build.js             组装演示数据及素材清单
│       ├── cloud.js             开发者工具云操作与数据库备份
│       ├── import.js            准备导入计划、上传素材与写入云库
│       ├── verify.js            核对演示内容、场地占用及日报流水
│       └── assets/              演示用场馆照片、教练肖像和客服码素材
└── tests/
    └── support.js               内存数据库和测试上下文，同目录按功能存放 *.test.js
```

## 新增或调整功能时的文件归属

- **页面与导航**　页面逻辑、布局、配置及专属样式放在 `miniprogram/pages/` 下对应的功能目录。新增页面在 `miniprogram/app.json` 注册。涉及工作台菜单时同步调整 `miniprogram/utils/navigation.js`。
- **云端业务**　小程序页面通过 `miniprogram/utils/api.js` 调用 `ops`。新操作放进对应业务模块的 `actions`，写操作同时登记到该模块的 `writes`。新增业务模块时，在 `cloudfunctions/ops/service.js` 接入统一分发与事务处理。
- **素材和数据**　工作台界面图标放在 `miniprogram/assets/`。演示照片和客服码原图放在 `setup/showcase/assets/`，导入后由云存储提供。调整演示教练介绍改 `setup/showcase/catalog.js`，调整历史订单和排期改 `setup/showcase/business.js`。
- **测试**　按功能在 `tests/` 下维护 `*.test.js`，从项目根目录运行 `node --test tests/*.test.js`。
