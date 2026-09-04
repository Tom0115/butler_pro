import { z } from 'zod';

// ---------------------------------------------------------------------------
// 金额/数量输入校验唯一工厂（9.10 钱相关设计；铁律 4：跨端常量唯一来源）
// - 各模块一律从本文件导入，禁止再散写 multipleOf(0.01)
// - 两位小数判断用整数化比较，绕开浮点取模（v % 0.01）的边界误判
// - 上限护栏对齐 DB 位宽 decimal(12,2)，与服务端 money.ts MAX_MONEY_2 一致
// ---------------------------------------------------------------------------

/** DB decimal(12,2) 上限：9999999999.99 */
export const MAX_MONEY_2 = 9999999999.99;

/** 是否合法的"分"位数（两位小数）：v×100 与最近整数差值在容差内即合法 */
const isTwoDecimals = (v: number): boolean =>
  Number.isFinite(v) && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;

/** 非负金额/数量（元，decimal(12,2)）：价格、数量、运费、收付金额等 */
export const money2 = (msg: string) =>
  z
    .number({ message: msg })
    .min(0, '不能为负')
    .max(MAX_MONEY_2, '金额超出允许范围')
    .refine(isTwoDecimals, '最多两位小数');

/** 带符号金额（期初往来余额等允许为负的场景，负 = 预付/多收） */
export const money2Signed = (msg: string) =>
  z
    .number({ message: msg })
    .min(-MAX_MONEY_2, '金额超出允许范围')
    .max(MAX_MONEY_2, '金额超出允许范围')
    .refine(isTwoDecimals, '最多两位小数');

/** 折扣率（百分比语义，100 = 无折扣）：0.01–100，最多两位小数 */
export const discountRate2 = () =>
  z
    .number()
    .min(0.01, '折扣率不合法')
    .max(100, '折扣率不合法')
    .refine(isTwoDecimals, '最多两位小数');
