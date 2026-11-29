import { z } from 'zod';
import { discountRateDtoSchema, discountRateInputSchema, moneyDtoSchema, moneyInputSchema, taxRateDtoSchema, taxRateInputSchema } from '../core/money-field.js';
import { DISCOUNT_RATE_DEFAULT_TEXT, TAX_RATE_DEFAULT_TEXT } from './constants.js';
import { idField, nullableIdField } from '../core/number-field.js';
import { nullableTextField } from '../core/text-field.js';
import { TEXT_LIMITS } from '../core/text-limits.js';

const amount = moneyInputSchema;

export const SaleItemDtoSchema = z.object({
  id: idField(),
  productId: idField().nullable(),
  productName: z.string(),
  productCode: z.string().nullable(),
  brand: z.string().nullable(),
  spec: z.string().nullable(),
  unitName: z.string(),
  qty: moneyDtoSchema(),
  preDiscountUnitPrice: moneyDtoSchema(),
  finalUnitPrice: moneyDtoSchema(),
  discountRate: discountRateDtoSchema(),
  lineAmount: moneyDtoSchema(),
  taxRate: taxRateDtoSchema(),
  taxAmount: moneyDtoSchema(),
  remark: z.string().nullable(),
  searchMatched: z.boolean(),
});

export type SaleItemDto = z.infer<typeof SaleItemDtoSchema>;

export const SaleItemInputSchema = z.object({
  productId: nullableIdField(),
  name: nullableTextField('名称', 100).default(null),
  qty: amount('数量必须是数字').refine((v) => Number(v) > 0, '数量须大于 0'),
  preDiscountUnitPrice: amount('折前成交单价必须是数字'),
  finalUnitPrice: amount('单价必须是数字'),
  unit: nullableTextField('单位', TEXT_LIMITS.unitName).default(null),
  spec: nullableTextField('规格', TEXT_LIMITS.spec).default(null),
  discountRate: discountRateInputSchema().default(DISCOUNT_RATE_DEFAULT_TEXT),
  taxRate: taxRateInputSchema().default(TAX_RATE_DEFAULT_TEXT),
  remark: nullableTextField('备注', TEXT_LIMITS.remark).default(null),
}).superRefine((value, ctx) => {
  if (value.productId == null) {
    if (value.name == null || value.name.trim() === '') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['name'], message: '自定义商品需填写名称' });
    }
    if (value.unit == null || value.unit.trim() === '') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['unit'], message: '自定义商品需填写单位' });
    }
  }
});

export type SaleItemInput = z.infer<typeof SaleItemInputSchema>;