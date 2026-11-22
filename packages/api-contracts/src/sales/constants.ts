// 销售域常量：单据明细行数上限与税率/折扣率默认值（wire 单源，前后端禁止散写）。

// 单据明细行数上限（销售/退货共用）：不是业务规定，而是补「无上限」的洞——此前数组只有 .min(1)，2MB body 允许塞几千行，服务端逐行 insert + 逐商品取库存行锁最终撞 statement_timeout(30s) 或请求超时(45s) 整单回滚，用户只看到「系统繁忙」；500 的依据：正常单据 <20 行、留两个数量级余量，千行级属 Excel 导入场景。
export const ORDER_ITEMS_MAX = 500;

// 默认税率 0.00 = 默认不加收、默认折扣率 100.00 = 默认无折扣（业务策略，不是金额规则；canonical 两位文本）
export const TAX_RATE_DEFAULT_TEXT = '0.00';
export const DISCOUNT_RATE_DEFAULT_TEXT = '100.00';
