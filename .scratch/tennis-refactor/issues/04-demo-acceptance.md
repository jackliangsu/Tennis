# 重建演示数据后，用哪些记录验收跨店业务？

Map: [Tennis 全项目业务规则重构](../map.md)

Type: grilling

Label: wayfinder:grilling

Status: open

Blocked by: 02

前置决定见 [哪些业务结果可以用来判定重构前后行为一致？](02-behavior-baseline.md)。

## Question

哪些验收需要双门店、同一教练、同一会员或跨日账务？哪些可以用内存用例完成，哪些还需要开发者工具、真机或已配置的支付测试环境？

沿用 [双门店手工样例](../../../README.md#东馆西馆手工验收样例) 对照 [演示数据生成](../../../setup/showcase/build.js)、[演示数据核对](../../../setup/showcase/verify.js) 和 [已有测试](../../../tests/showcase.test.js)。例如，东馆充值、西馆余额订场并取消后，应能从两馆日报核对实收、余额消费和退款。确定各场景需要的最少种子数据、观察入口及预期结果。

本工单的结论是可重复执行的验收方案。实际导入演示环境属于后续实施。
