import { z } from 'zod';
import { PageQuerySchema } from '../core/pagination.js';
import { dateStringSchema } from '../core/date-field.js';
import { optionalIdField } from '../core/number-field.js';
import { searchKeyword } from '../core/text-field.js';

export function salesDocListBaseQuerySchema() {
  return PageQuerySchema.extend({
    keyword: searchKeyword(),
    dateFrom: dateStringSchema.optional(),
    dateTo: dateStringSchema.optional(),
    hideCancelled: z.boolean().optional(),
    customerId: optionalIdField(),
  });
}