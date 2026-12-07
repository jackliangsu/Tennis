# 首批规则由哪里负责，调用方需要知道什么？

Map: [Tennis 全项目业务规则重构](../map.md)

Type: grilling

Label: wayfinder:grilling

Status: open

Blocked by: 01, 02

前置决定见 [用哪次业务规则变更衡量重构收益？](01-rule-change.md) · [哪些业务结果可以用来判定重构前后行为一致？](02-behavior-baseline.md)。

## Question

对选定的变更，从真实调用入口列出谁取得数据、谁判断业务条件、谁提交结果。比较沿用当前接口与调整接口两种方案：各需改动哪些调用方，是否会出现两个地方分别决定同一件事？现有共用逻辑有没有已经满足目标的部分？

检查权限、重复提交和事务重试穿过该接口时的可观察结果。入口包括 [统一业务分发](../../../cloudfunctions/ops/service.js)，涉及支付时还要看 [微信支付及定时核对](../../../cloudfunctions/ops/wechat-pay.js)。选定首批的责任归属、测试入口及独立可演示的范围，并记录取舍。
