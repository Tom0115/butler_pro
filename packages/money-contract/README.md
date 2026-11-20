# @butler/money-contract

金额 wire 契约层（依赖 @butler/money-kernel + zod，不依赖 api-contracts）。

- schemas：请求输入校验（金额/数量/费率均为十进制文本；费率为 0–100 百分比、折扣率下限 0.01；费率/数量拒绝负零；非负数量用 positiveQuantityInputSchema）
- dto：响应 canonical 文本校验（金额/数量/费率严格两位小数文本），工厂支持自定义文案
- limits：位宽/折扣边界常量，派生自 @butler/money-kernel
