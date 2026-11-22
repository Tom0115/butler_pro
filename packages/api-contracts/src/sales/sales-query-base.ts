import { z } from 'zod';
import { PageQuerySchema } from '../core/pagination.js';
import { dateString } from '../core/date-field.js';
import { optionalIdField } from '../core/number-field.js';
import { searchKeyword } from '../core/text-field.js';

export function salesDocListBaseQuerySchema() {
  return PageQuerySchema.extend({
    keyword: searchKeyword(),
    dateFrom: dateString.optional(),
    dateTo: dateString.optional(),
    hideCancelled: z.boolean().optional(),
    customerId: optionalIdField(),
  });
}