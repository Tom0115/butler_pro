# @butler/money-contract

金额 wire 契约层（依赖 @butler/money-kernel + zod，不依赖 api-contracts）。

- schemas：请求输入校验（金额/数量字符串 ≤2 位、费率 number 0–100）
- dto：响应 canonical 文本校验（严格两位小数）
- codec：parse/safeParse/serialize（safeParse 返回 WireResult，错误带内核 code/category）
- wire-errors：MoneyError → WireViolation 映射；`message` 为契约层默认用户文案，`diagnostic` 才是内核原文；`code` 为内核码（ERR.MONEY.* 的翻译留在 api-contracts/server）
