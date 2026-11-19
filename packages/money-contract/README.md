# @butler/money-contract

金额 wire 契约层（依赖 @butler/money-kernel + zod，不依赖 api-contracts）。

- schemas：请求输入校验（金额/数量/费率均为十进制文本；费率为 0–100 百分比、折扣率下限 0.01）
- dto：响应 canonical 文本校验（金额/数量/费率严格两位小数文本）
- codec：parse/safeParse/serialize（输入只接受 wire 文本；非文本返回 INVALID_DECIMAL；safeParse 返回 WireResult）
- wire-errors：MoneyError → WireViolation 映射；`message` 为契约层默认用户文案，`diagnostic` 才是内核原文；`code` 为内核码（ERR.MONEY.* 的翻译留在 api-contracts/server）
