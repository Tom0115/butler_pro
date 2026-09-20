// ---------------------------------------------------------------------------
// server 侧金额唯一 import 入口。
// 计算内核已下沉 @butler/money-core（2026-09-20，与契约包/前端展示适配层共用）：
// 常量、形态校验、Decimal 运算（half-up + precision 50）、wire 出口、折扣价、
// 行金额、最大余数法分摊、MoneyError 一律从内核导出。
// 本文件 export * 保持全部调用点 import 路径不变；MoneyError 由全局异常过滤器
// （common/filters/http-exception.filter）协议化为 ERR.MONEY 叶子值。
// ---------------------------------------------------------------------------

export * from '@butler/money-core';
