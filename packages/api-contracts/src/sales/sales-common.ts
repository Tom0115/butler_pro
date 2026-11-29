import { z } from 'zod';
import { idField } from '../core/number-field.js';
import { searchKeyword } from '../core/text-field.js';

export const SALE_DOC_STATUS = {
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
} as const;

export type SaleDocStatus = (typeof SALE_DOC_STATUS)[keyof typeof SALE_DOC_STATUS];

export const saleDocStatusSchema = z.enum([
  SALE_DOC_STATUS.COMPLETED,
  SALE_DOC_STATUS.CANCELLED,
]);

export const SalesIdSchema = z.object({ id: idField() });
export type SalesIdDto = z.infer<typeof SalesIdSchema>;

export const SalesDetailQuerySchema = SalesIdSchema.extend({
  keyword: searchKeyword(50),
});
export type SalesDetailQueryDto = z.infer<typeof SalesDetailQuerySchema>;

export const NamedRefDtoSchema = z.object({ id: idField(), name: z.string() });
export type NamedRefDto = z.infer<typeof NamedRefDtoSchema>;