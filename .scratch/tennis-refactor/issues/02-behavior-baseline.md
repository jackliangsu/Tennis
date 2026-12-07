# 哪些业务结果可以用来判定重构前后行为一致？

Map: [Tennis 全项目业务规则重构](../map.md)

Type: grilling

Label: wayfinder:grilling

Status: open

Blocked by: None

## Question

从顾客、教练、门店前台、门店管理员和商户管理员的入口看，哪些代表性结果足以判定一次内部改动保持了业务承诺？当 PRD、当前行为与测试有差异时，哪一项预期需要负责人裁定？

从 [PRD 核心验收标准](../../../PRD.md#十核心验收标准) 选例。可以用“两个前台争最后一个时段，只成功一单”“跨店排课冲突时不扣课，只显示异店忙碌时间”“A 店充值、B 店消费，两店各自正确记账”检查同一变更的不同后果。[订场测试](../../../tests/booking.test.js) · [教学测试](../../../tests/customer-teaching.test.js) · [日报测试](../../../tests/payment-report.test.js)

为入选案例记下入口、可观察结果、现有自动化或手工验收，以及基线所用版本。将未覆盖的行为和已知分歧标出来，供写规格时选择。
