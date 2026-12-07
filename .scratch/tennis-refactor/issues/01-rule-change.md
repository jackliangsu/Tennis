# 用哪次业务规则变更衡量重构收益？

Map: [Tennis 全项目业务规则重构](../map.md)

Type: grilling

Label: wayfinder:grilling

Status: open

Blocked by: None

## Question

选一个项目负责人认为有代表性的变更，记录今天要读哪些入口、哪些地方各自作出业务判断，以及漏改后谁会看到什么结果。若有最近一次实际改动，优先用它。

两个可比较的例子：

- 调整场地占用规则。顾客锁场、前台代订、团课和正式私教课都用到场地。核对已有共用逻辑，以及调用方各自仍要知道什么。[订场与占用](../../../cloudfunctions/ops/booking.js) · [顾客下单](../../../cloudfunctions/ops/customer-commerce.js) · [活动排场](../../../cloudfunctions/ops/activities.js) · [教练排课](../../../cloudfunctions/ops/customer-teaching.js)
- 调整取消或退款规则。比较顾客取消、门店取消和微信迟到通知，追踪何时释放资源、何时记账、日报如何追溯原单。[微信支付](../../../cloudfunctions/ops/wechat-pay.js) · [支付与退款用例](../../../tests/customer-wechat-pay.test.js)

结论应给出一个具体变更、选择它的原因，以及重构后可以用同一变更检验的预期改善。
