'use strict'

const {recordKey, image} = require('../../cloudfunctions/ops/content')

const venues = [
  {
    id:'ace-riverside', name:'滨江网球中心', address:'澄江市滨江区潮汐路 28 号，滨江体育公园东门',
    courts:['江畔一号场','观潮二号场','落日三号场'], staffId:'staff-river-manager', manager:'许澄',
    rally:'江畔日落双打局', wechat:'ACE_River_Demo',
    guide:{
      hours:'每日 07:00–22:00', phone:'021-0000-0101',
      facilities:'一号场东侧设更衣室和储物柜，二号场入口设饮水点。接待亭提供成人及青少年球拍借用。'
    },
    coaches:[
      {name:'林屿', phone:'14000000001', bio:'林屿负责滨江馆成人入门和底线相持训练。第一堂课从握拍、准备姿势和落点判断开始，让初学者先打出连续三拍。', tip:'每节课的最后十分钟，他会把当天练习放进一局短分对抗。建议穿硬地网球鞋，提前十分钟完成热身。',
        credentials:['PTR认证教练员', '成人网球启蒙课程导师证书', 'ACE底线多球教学考核合格证'],
        results:['2016 澄江大学生网球赛男子单打第三名', '2022 江岸硬地分级赛男子4.0组单打第一名', '2024 滨江春季单打联赛男子公开组第二名']},
      {name:'沈知夏', phone:'14000000002', bio:'沈知夏带领双打网前与发接发课程。她习惯先画出两位搭档的站位，再根据来球调整交叉补位和上网时机。', tip:'第一次参加双打训练，可以和熟悉的搭档一起到场，也可以由前台协助配对。',
        credentials:['RSPA认证教练员', 'ACE双打网前截击专项教学证书', '俱乐部女子双打训练营导师证书'],
        results:['2017 江城大学生网球锦标赛女子双打第二名', '2023 林苑春季混双邀请赛混合双打第三名', '2025 江畔杯双打邀请赛女子双打第一名']},
      {name:'陆衡',phone:'14000000005',bio:'陆衡带成人球友练习发球。先把抛球稳定在身前，再用连续录像观察触球位置。',tip:'训练结束前会各试一组平击和切削发球，找出更容易发进二区的动作。',
        credentials:['国家一级网球运动员', 'ACE发球技术分析进阶证书', '网球发球高速摄影研修结业证书'],
        results:['2006 华中高校网球邀请赛男子单打第一名', '2018 江湾硬地公开赛男子双打第三名', '2024 滨江秋季公开赛男子40岁组单打第一名']},
      {name:'周弦',phone:'14000000006',bio:'周弦负责青少年步法课。用标志碟和抛接球游戏，让孩子在来球前学会分腿垫步。',tip:'穿合脚的运动鞋即可，每组练习之间都留有喝水和放松的时间。',
        credentials:['RFCA少儿体适能指导员', '青少年网球步法训练营导师证书', 'ACE分龄敏捷训练考核合格证'],
        results:['2014 林苑青少年网球赛U18女子单打第二名', '2019 澄江高校网球联赛女子团体第三名', '2025 澄江俱乐部联赛女子单打并列第三名']},
      {name:'韩川',phone:'14000000007',bio:'韩川擅长双反击球，把反手底线分成直线与斜线两个落点区，让学员逐步拉长相持。',tip:'可带上平时使用的球拍，第一组先按自己的节奏打十个球。',
        credentials:['国家二级网球运动员', 'ACE双手反拍专项教学证书', '硬地底线相持训练研修结业证书'],
        results:['2013 湖北大学生网球赛男子单打第三名', '2020 滨江冬季网球联赛男子双打第二名', '2023 江湾硬地挑战赛男子单打第三名']},
      {name:'程芮',phone:'14000000008',bio:'程芮的双打课从搭档之间的呼应开始。通过二对一练习，学员轮流体验封网和补位。',tip:'一个人也可以参加，教练会按击球节奏匹配搭档。',
        credentials:['ACE双打战术课程导师证书', '双打封网与交叉补位研修结业证书', '俱乐部团体赛教练培训证书'],
        results:['2011 澄江城市网球赛女子双打第一名', '2019 江岸俱乐部对抗赛混合团体第三名', '2024 江畔杯双打邀请赛混合双打第二名']},
      {name:'徐恺',phone:'14000000009',bio:'徐恺带领晚场体能与移动训练，练习短距离启动、交叉步回位和失位后的防守高球。',tip:'训练分为短组，每组后记录一次能否在对手击球前回到准备位置。',
        credentials:['网球专项体能教练培训证书', 'ACE变向移动与减速训练证书', '运动表现测评研修结业证书'],
        results:['2015 重庆青少年网球赛男子单打第二名', '2017 湖北青少年网球赛男子单打第一名', '2019 大学生网球比赛男子单打第三名', '2021 大学生网球比赛男子单打第二名']},
      {name:'温岚',phone:'14000000010',bio:'温岚长期带领成人重返球场课程，从小场轻击过渡到底线对拉，帮助学员找回手感。',tip:'初次上课先说明最近的运动频率，教练会据此调整喂球间隔。',
        credentials:['社会体育指导员（网球）', 'ACE成人分级教学进阶证书', '常青组网球循序返场课程导师证书'],
        results:['2008 江城职工网球赛女子双打第二名', '2017 滨江社区网球联赛女子团体第一名', '2024 澄江常青杯女子40岁组双打第二名']}
    ],
    courses:[['底线相持入门',6,90],['双打网前进阶',8,120],['发接发专项诊断',3,45]],
    articles:[
      {title:'在江畔，把最后一球打到日落', category:'球友活动', cover:'action', body:'周末的双打友谊局没有淘汰赛。签到后大家先抽签配对，每四局轮换一次搭档，新来的球友也能很快找到节奏。', image:'hero', closing:'下一场继续在二号场集合。文末可查看场次时间与余位，报名时请按自己的打球经验选择合适分组。', related:true},
      {title:'沈知夏的网前站位课', category:'教练手记', cover:'coach2', body:'搭档发球时，网前球员该站在哪里？沈知夏建议先观察接发者的拍面，再决定是否向中路跨出第一步。', image:'action', closing:'两人一组练习：发球后先守一拍直线，再交换站位。把注意力放在脚下的小步调整上，比盲目抢网更有效。'},
      {title:'第一次来滨江馆，从东门怎么走', category:'到馆手册', cover:'guide', body:'从潮汐路东门进入后，沿步道可看到蓝色硬地球场。请先到一号场旁的接待亭报到，雨天记得提前确认场地情况。', image:'hero', closing:'在接待亭可借用球拍和备用球。更衣室在场地东侧，训练结束后可沿江边步道放松。'}
    ]
  },
  {
    id:'ace-park', name:'森庭网球公园', address:'澄江市林苑区栎园街 16 号，森庭体育园西门',
    courts:['林荫一号场','木梁二号场','青苗三号场'], staffId:'staff-park-manager', manager:'陆青',
    rally:'林间晚风双打局', wechat:'ACE_Park_Demo',
    guide:{
      hours:'每日 07:00–22:00', phone:'021-0000-0102',
      facilities:'一、二号场设有顶棚。接待台旁有家庭更衣间，三号场外设家长等候席和饮水机，可借儿童短柄球拍。'
    },
    coaches:[
      {name:'贺远',phone:'14000000003',bio:'贺远负责森庭馆进阶训练，擅长用落点任务解释脚步移动。学员从中场出发，先找球与身体的合适距离，再完成回位。',tip:'推荐已有基础、想改善正反手衔接的球友参加。课后可和教练一起复盘最容易失位的一次击球。',
        credentials:['ITF认证教练员', 'ACE移动击球进阶教学证书', '网球多落点步法研修结业证书'],
        results:['2010 林苑大学生网球赛男子双打第三名', '2021 澄江室内网球巡回赛男子单打第一名', '2025 森庭室内公开赛男子单打第二名']},
      {name:'江禾',phone:'14000000004',bio:'江禾负责青少年短式网球和亲子启蒙。训练从接滚地球开始，在小场地中逐步加入抛接、转肩和对拉。',tip:'第一次训练建议轻装上场，自带水杯。教练将根据身高推荐红球、橙球或绿球，并帮助家长了解训练目标。',
        credentials:['儿童短式网球指导员证书', 'ACE红球至绿球分级教学证书', '亲子网球小场对抗研修结业证书'],
        results:['2016 森庭春季网球赛女子单打第三名', '2020 栎园球友邀请赛女子双打第二名', '2024 森庭俱乐部团体赛混合团体第一名']},
      {name:'叶棠',phone:'14000000011',bio:'叶棠负责青少年橙球组，通过半场小比赛让孩子学会判断落点、自己报分。',tip:'家长可在护网外观看，课后教练会示范一个适合在家复习的抛接练习。',
        credentials:['青少年橙球教学培训证书', 'ACE小场地比赛组织导师证书', '儿童网球计分教学研修证书'],
        results:['2012 林苑青少年分龄赛U18女子双打第一名', '2018 澄江高校网球交流赛女子单打第二名', '2025 林苑春季邀请赛女子双打第三名']},
      {name:'秦岳',phone:'14000000012',bio:'秦岳教授切削和网前过渡。学员从中场处理低球，逐渐练习跟进截击与回位。',tip:'建议已经能连续完成三拍对拉的球友参加，首次训练会先观察握拍。',
        credentials:['ACE中场进攻专项教学证书', '反手切削与随球上网研修结业证书', '俱乐部成人进阶网球班导师证书'],
        results:['2005 江城高校杯男子双打第一名', '2016 栎园夏季网球赛男子单打第三名', '2024 森庭室内公开赛男子40岁组单打第二名']},
      {name:'蒋舒',phone:'14000000013',bio:'蒋舒带初学者建立发接发习惯，从判断左右发球区开始，练习侧身和稳定回球。',tip:'课后可带走一组发球前的小流程，在下次练习时逐项复习。',
        credentials:['ACE发接发基础教学证书', '接发站位与线路判断研修结业证书', '成人零基础网球集训营助教证书'],
        results:['2016 澄江青少年网球分站赛U16女子单打第三名', '2021 林苑大学生网球赛混合双打第一名', '2025 林苑秋季单打赛女子公开组第二名']},
      {name:'罗骁',phone:'14000000014',bio:'罗骁擅长双打战术，常让两组学员交换场上位置，体验发球方与接发方不同的视线。',tip:'对抗间歇会用场地示意图复盘一次转守为攻的选择。',
        credentials:['国家二级网球裁判员', 'ACE双打阵形分析导师证书', '网球团体赛临场指导研修证书'],
        results:['2011 江岸大学生网球赛男子双打第二名', '2020 澄江业余网球总决赛混合双打第三名', '2024 森庭搭档杯男子双打第一名']},
      {name:'纪宁',phone:'14000000015',bio:'纪宁带亲子网球和成人启蒙课，常以双人接力和短网拉球帮助学员掌握控球力度。',tip:'第一次课由教练根据身高和挥拍节奏选用练习球。',
        credentials:['亲子网球指导员培训证书', 'ACE短网控球启蒙教学证书', '低龄儿童球感游戏设计研修证书'],
        results:['2009 林苑职工网球赛女子单打第二名', '2018 栎园家庭网球邀请赛亲子双打第一名', '2025 澄江常青杯女子40岁组单打并列第三名']},
      {name:'邱朗',phone:'14000000016',bio:'邱朗负责进阶正手专项，把来球拆成浅球、深球和高弹三类，分别练习移动和击球点。',tip:'学员会在最后一组自由对拉中尝试把球打向两个不同的目标区。',
        credentials:['ACE正手进阶技术导师证书', '网球高弹球处理专项研修证书', '底线落点与击球节奏教学培训证书'],
        results:['2014 江岸青少年网球赛U18男子单打第一名', '2019 江城高校网球联赛男子团体第二名', '2025 森庭青年邀请赛男子公开组单打第三名']}
    ],
    courses:[['移动步法精修',6,90],['青少年短网启蒙',8,120],['亲子双人基础',3,45]],
    articles:[
      {title:'换个搭档，打一场林间双打', category:'球友活动', cover:'action', body:'周末的木梁场馆迎来一场轮转双打。新搭档先用三分钟商量发球顺序，再来一轮短局；场边记分也由大家轮流参与。', image:'hero', closing:'想体验晚场对抗，可从文末进入下一场畅打。请提前到西门接待台签到，留出充分热身时间。', related:true},
      {title:'江禾的红球小场地练习', category:'教练手记', cover:'coach2', body:'对第一次拿拍的孩子，江禾先把目标定为“让球在拍面上停一下”。熟悉球感后，再练习和搭档隔网滚动、接住和回传。', image:'action', closing:'家长可以在场边陪伴，把注意力放在孩子是否主动移动、是否愿意接下一球。'},
      {title:'带孩子来打球，包里放什么', category:'到馆手册', cover:'guide', body:'带好水杯、替换上衣和适合运动的球鞋。西门接待台可以借用青少年球拍，首次训练时教练会协助确认长度。', image:'action', closing:'集合前请到三号场外热身，等候席位于球场护网外。雨天到场前，记得先查看场地安排。'},
      {kv:true, title:'森庭开业，从西门出发逛球场', category:'开业活动', cover:'kv-opening', image:'guide',
        body:'第一次来森庭，可以从林苑区栎园街 16 号西门进场，到接待台看看今天有哪些开放场次。想试试球拍手感？告诉前台你是第一次拿拍，还是已经能和搭档对拉，方便找到适合自己的上场方式。',
        closing:'开业到馆小路线：先到场边看一组双打，再去有顶棚的林荫一号场、木梁二号场认认场地。带孩子的家庭可以先到青苗三号场外的等候席。想参加当天活动，回首页点「近期可报名」查看时间、费用和余位；到场前也可联系门店客服。'},
      {kv:true, title:'练步法还是打短网？听听教练的建议', category:'课程与教练', cover:'kv-coaches', image:'coach1',
        body:'球来了却总差半步？在「移动步法精修」里，可以跟着贺远教练从一次分腿垫步开始，找到身体和球之间舒服的距离，再练击球后的回位。第一次带孩子上场，可以了解「青少年短网启蒙」，从接球、报分到完成一小局；想一起练球的家庭，可以看看「亲子双人基础」。',
        closing:'不同教练关注的细节也不同。叶棠擅长用半场小游戏教孩子判断落点，罗骁会让搭档交换站位来练双打配合。回到首页点开「教练团队」中的头像，可查看各位教练的介绍和资质；想安排体验课，可先通过首页客服微信联系门店。'},
      {kv:true, title:'来森庭畅打，轮换搭档认识新球友', category:'畅打活动', cover:'kv-rally', image:'action',
        body:'想找球搭子，可以从一场轮转双打开始。到场后先告诉接待人员你的打球经验，和搭档用几拍慢球热身。上场前商量好谁接中路球、谁先守网；一轮结束后按现场安排轮换，下一局就能认识新的球友。',
        closing:'回首页点「畅打」，选一个合适的场次，详情里可以查看开场时间、场地、费用和余位。确认适合自己的水平和时间后，点「提交报名」。当天的分组和轮换方式以场次说明或现场安排为准。'}
    ]
  }
]

const members = [
  ['唐以宁','silver'],['陈书航','silver'],['孟星禾','silver'],['许今安','silver'],
  ['方予川','gold'],['夏知言','gold'],['宋清越','silver'],['陶未央','']
]

function dayFrom(date, offset) {
  return new Date(Date.parse(date+'T00:00:00Z') + offset * 86400000).toISOString().slice(0,10)
}

function buildCatalog({date,images,now=Date.now()}) {
  const docs = []
  const put = (collection,id,value) => docs.push({collection,id,value})
  const at = (offset, clock) => Math.min(now, Date.parse(dayFrom(date,offset)+'T'+clock+':00+08:00'))
  put('settings','global',{advanceDays:7,cancelHours:{booking:2,group:2,open:2,event:24}})
  for (const [id,name,days,rate] of [['silver','银拍会员',14,90],['gold','金拍会员',21,85]]) {
    put('levels','ace-'+id,{name,advanceDays:days,bookingDiscount:rate,groupDiscount:rate,openDiscount:rate})
  }
  members.forEach(([name,tier],i) => {
    put('members','ace-m'+String(i+1).padStart(2,'0'),{name,number:'ACE'+(1001+i),balance:0,
      levelId:tier ? 'ace-'+tier : '',expiresOn:tier ? dayFrom(date,i===6 ? 11 : 130+i*9) : ''})
  })
  venues.forEach((venue,venueIndex) => {
    const storeId = venue.id
    const media = images[storeId]
    for (const slot of ['hero','action','guide','qr']) image({storeId},media?.[slot],true)
    put('stores',storeId,{name:venue.name,address:venue.address,enabled:true})
    const scope = {storeId}
    const home = (section,value) => put('settings',recordKey(storeId,section),{storeId,value,version:1})
    venue.courts.forEach((name,i) => {
      put('courts',storeId+'-c'+(i+1),{storeId,name,number:'0'+(i+1),open:'07:00',close:'22:00'})
    })
    for (const [tag,start,end,price] of [['day','07:00','18:00',4000],['night','18:00','22:00',6000]]) {
      put('prices',storeId+'-'+tag,{storeId,courtId:'',date:'',weekday:-1,start,end,price})
    }
    put('prices',storeId+'-open-day',{storeId,courtId:storeId+'-c3',date:dayFrom(date,3),weekday:-1,start:'09:00',end:'12:00',price:3000})
    venue.coaches.forEach((coach,i) => {
      const coachId = storeId+'-coach'+(i+1)
      put('coaches',coachId,{storeId,name:coach.name,phone:coach.phone,enabled:true})
      put('settings',recordKey(storeId,'coachProfile',coachId),{storeId,coachId,version:1,photo:image({storeId},media['coach'+(i+1)],true),
        blocks:[
          {type:'text',value:['资质认证',...coach.credentials].join('\n')},
          {type:'text',value:['比赛成绩',...coach.results].join('\n')},
          {type:'text',value:coach.bio},
          {type:'image',value:i ? media.hero : media.action},
          {type:'text',value:coach.tip}
        ]})
    })
    const courseList = venue.courses.map(([name,totalHours,validDays],i) => {
      const id = storeId+'-course'+(i+1)
      const course = {storeId,name,totalHours,validDays,coachIds:[storeId+'-coach'+(i===1 ? '2':'1')]}
      put('courses',id,course)
      return {id,...course}
    })
    const rallyId = storeId+'-rally'
    const rallyLabel = '畅打 · '+venue.rally+' · '+dayFrom(date,1)+' · 18:30'
    const featuredBanners = []
    const articles = venue.articles.map((a,i) => {
      const id = storeId+'-story'+(i+1)
      const article = {title:a.title,category:a.category,cover:media[a.cover],blocks:[
        {type:'text',value:a.body},{type:'image',value:media[a.image]},{type:'text',value:a.closing}],
        activityId:a.related ? rallyId : '',activityLabel:a.related ? rallyLabel : ''}
      put('settings',recordKey(storeId,'article',id),{storeId,version:1,value:article})
      if (a.kv) featuredBanners.push({image:article.cover,description:a.title,target:'article',targetId:id,targetName:a.title})
      return {id,name:a.title,category:a.category,createdAt:a.kv ? now-i : at(-1-i*3,'12:30'),version:1}
    })
    home('articles',articles)
    home('banners',featuredBanners.length ? featuredBanners : [
      {image:media.hero,description:venue.name+' · 球场一览',target:'none',targetId:'',targetName:''},
      {image:media.action,description:venue.rally+' · 开放报名',target:'activity',targetId:rallyId,targetName:rallyLabel},
      {image:media.coach2,description:articles[1].name,target:'article',targetId:articles[1].id,targetName:articles[1].name}
    ])
    home('guide',{...venue.guide})
    home('contact',{wechat:venue.wechat,qr:media.qr})

    function change(refId,business,memberId,offset,clock,note,before,after,holdingId='',received=0) {
      const common = {...scope,memberId,day:dayFrom(date,offset),createdAt:at(offset,clock),actorId:venue.staffId,
        actorName:venue.manager,business,refId,note}
      put('changes',refId+'-chg',{...common,before,after,holdingId})
      if (received) put('ledger',refId+'-pay',{...common,kind:'offline',amount:received,method:'offline'})
      const actions = {membership:'setMembership',courseGrant:'grant',courseAdjust:'adjustHolding',courseRevoke:'revoke'}
      put('audit',refId+'-log',{...scope,scope:'store',day:common.day,createdAt:common.createdAt,actorId:venue.staffId,
        actorName:venue.manager,action:'management.'+actions[business],refId:holdingId || memberId})
    }
    members.forEach(([,tier],i) => {
      if (!tier || i%2 !== venueIndex) return
      const memberId = 'ace-m'+String(i+1).padStart(2,'0')
      const member = docs.find(row=>row.collection==='members' && row.id===memberId).value
      change(memberId+'-tier','membership',memberId,-20+i,'10:25','会员等级启用',{levelId:'',expiresOn:''},
        {levelId:member.levelId,expiresOn:member.expiresOn})
    })
    // The same player can own separate courses in both stores. Each receipt traces to the original grant.
    const grants = venueIndex===0 ? [
      {member:1,course:0,daysAgo:9,amount:216000,adjust:true},
      {member:3,course:1,daysAgo:0,amount:304000},
      {member:5,course:2,daysAgo:5,amount:108000},
      {member:2,course:2,daysAgo:12,amount:0,revoke:true}
    ] : [
      {member:1,course:2,daysAgo:3,amount:99000},
      {member:4,course:0,daysAgo:0,amount:204000},
      {member:6,course:1,daysAgo:8,amount:288000,adjust:true},
      {member:8,course:2,daysAgo:6,amount:0,revoke:true}
    ]
    grants.forEach((g,i) => {
      const template = courseList[g.course]
      const memberId = 'ace-m'+String(g.member).padStart(2,'0'), id=storeId+'-hold'+(i+1)
      const startsOn = dayFrom(date,-g.daysAgo), expiresOn=dayFrom(startsOn,template.validDays-1)
      const holding = {storeId,memberId,templateId:template.id,name:template.name,coachIds:template.coachIds,
        totalHours:template.totalHours,remainingHours:template.totalHours,startsOn,expiresOn,revoked:false,createdAt:at(-g.daysAgo,'07:05')}
      change(id,'courseGrant',memberId,-g.daysAgo,'07:05',g.amount ? '门店购课，线下全额收款' : '发放球友体验权益',{},
        {remainingHours:holding.remainingHours,expiresOn},id,g.amount)
      if (g.adjust || g.revoke) {
        const before={remainingHours:holding.remainingHours,expiresOn:holding.expiresOn,revoked:false}
        if (g.adjust) holding.expiresOn=dayFrom(expiresOn,7)
        if (g.revoke) {holding.revoked=true;holding.remainingHours=0}
        const after={remainingHours:holding.remainingHours,expiresOn:holding.expiresOn,revoked:holding.revoked}
        change(id+(g.revoke ? '-recall':'-extend'),g.revoke ? 'courseRevoke':'courseAdjust',memberId,-1,'16:40',
          g.revoke ? '学员放弃赠送名额，按申请收回' : '因场地维护，课程有效期顺延七天',before,after,id)
      }
      put('holdings',id,holding)
    })
  })
  return docs
}

module.exports = {buildCatalog}
