import { z } from 'zod';
import { MAX_DISCOUNT_RATE, MIN_DISCOUNT_RATE, type MoneyScale } from './money-core/constants.js';
import { isCanonicalMoneyText, isMoneyTextInRange, isMoneyTextShape } from './money-core/shape.js';

// 金额契约层（唯一 wire 事实源）：常量与形态谓词的真源在本目录 core/money-core（随 api-contracts 一同发布）；输入必须是字符串文本（1~2 位小数，number 一律拒绝），输出严格 canonical（如 "12.00"），服务端计算用 Decimal，本模块只做纯字符串校验（零浮点）。

// 金额常量与形态谓词：契约面出口（包内其它契约文件从 './money.js' 复用；server/client 从包根 @butler/api-contracts 导入）
export {
  MAX_MONEY_2,
  MAX_MONEY_4,
  MIN_DISCOUNT_RATE,
  MAX_DISCOUNT_RATE,
  TAX_RATE_OPTIONS,
  DEFAULT_TAX_RATE,
} from './money-core/constants.js';
export type { MoneyScale, TaxRate } from './money-core/constants.js';
export { isMoneyTextInRange, isMoneyTextShape, isCanonicalMoneyText } from './money-core/shape.js';

// 非负金额（元，decimal(12,2)）：价格、金额、运费、收付金额等
export const moneySchema = (msg = '金额必须是最多两位小数的数字文本（不能为负）') =>
  z
    .string({ error: '金额必须为字符串文本（禁止 number 类型）' })
    .refine((v) => isMoneyTextShape(v, 2), msg)
    .refine((v) => !v.startsWith('-'), '金额不能为负')
    .refine((v) => isMoneyTextInRange(v, 2), '金额超出允许范围');

// 带符号金额：期初往来余额、盘点差异等（负 = 预付/多收/盘亏）
export const signedMoneySchema = (msg = '金额必须是最多两位小数的数字文本') =>
  z
    .string({ error: '金额必须为字符串文本（禁止 number 类型）' })
    .refine((v) => isMoneyTextShape(v, 2), msg)
    .refine((v) => isMoneyTextInRange(v, 2), '金额超出允许范围');

// 数量（decimal(12,2)，语义独立于金额：计量值会累加进库存）：口径与金额一致，默认文案按「数量」域独立成厂——此前直接别名金额工厂，漏传自定义文案的调用点会把数量说成「金额」。
export const quantitySchema = (msg = '数量必须是最多两位小数的数字文本') =>
  z
    .string({ error: '数量必须为字符串文本（禁止 number 类型）' })
    .refine((v) => isMoneyTextShape(v, 2), msg)
    .refine((v) => isMoneyTextInRange(v, 2), '数量超出允许范围');

// 折扣率（number）：百分比 0.01~100、最多两位小数；范围常量与 money-core applyDiscountRate 共用事实源；不用 normalizeMoneyInput（z.number() 需保持 number 类型）
export const discountRateSchema = () =>
  z
    .number()
    .min(MIN_DISCOUNT_RATE, '折扣率不合法')
    .max(MAX_DISCOUNT_RATE, '折扣率不合法')
    .refine((v) => /^\d+(\.\d{1,2})?$/.test(String(v)), '最多两位小数');

// 税率（number，不含税价口径）：自由输入 0–100、最多两位小数（0 = 免税）；常用候选清单唯一事实源 = money-core TAX_RATE_OPTIONS（仅供开单候选下拉展示）；内核 taxOf 只做范围护栏，范围与精度合法性在此把关（输入端拒绝，不静默归一）。
export const taxRateSchema = () =>
  z
    .number({ error: '税率必须为数字' })
    .min(0, '税率不能小于 0')
    .max(100, '税率不能大于 100')
    .refine((v) => /^\d+(\.\d{1,2})?$/.test(String(v)), '税率最多两位小数');

// 响应体 DTO 工厂（严格：只接受 canonical 固定位数文本，不归一）

// canonical DTO 公共件：形态 + -0 拒绝 + 值域，规则全部来自 isCanonicalMoneyText
function canonicalDto(scale: MoneyScale, msg: string) {
  return z.string().refine((v) => isCanonicalMoneyText(v, scale), msg);
}

// 非负金额 DTO：固定两位小数文本
export const moneyDtoSchema = (msg = '金额文本必须为两位小数字符串') =>
  canonicalDto(2, msg).refine((v) => !v.startsWith('-'), '金额不能为负');

// 带符号金额 DTO：固定两位小数文本
export const signedMoneyDtoSchema = (msg = '金额文本必须为两位小数字符串') =>
  canonicalDto(2, msg);

// 数量 DTO：固定两位小数文本（可负：盘点差异等），文案按「数量」域（同 quantitySchema）
export const quantityDtoSchema = (msg = '数量文本必须为两位小数字符串') =>
  canonicalDto(2, msg);

// 成本/均价 DTO：固定四位小数文本
export const costDtoSchema = (msg = '成本文本必须为四位小数字符串') =>
  canonicalDto(4, msg);
