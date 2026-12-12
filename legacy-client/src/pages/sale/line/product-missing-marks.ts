import { ERR, type ProductNotFoundDetails } from '@butler/api-contracts';
import type { RequestError } from '@/api/client';

interface ProductLineLike {
  productId?: string | null;
}

export function productMissingMarks(
  err: unknown,
  lines: readonly ProductLineLike[],
): { marks: Record<string, string>; first: { row: number; key: string } | null } | null {
  const e = err as RequestError;
  if (e?.code !== ERR.PRODUCT.NOT_FOUND) return null;
  const details = e.details as Partial<ProductNotFoundDetails> | undefined;
  const ids = new Set(Array.isArray(details?.missingProductIds) ? details.missingProductIds : []);
  const marks: Record<string, string> = {};
  let first: { row: number; key: string } | null = null;
  lines.forEach((line, row) => {
    if (line.productId != null && ids.has(line.productId)) {
      marks[`${row}:name`] = '商品不存在或已被删除';
      if (!first) first = { row, key: 'name' };
    }
  });
  return { marks, first };
}
