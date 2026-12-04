import { PRICE_TARGET } from '@butler/api-contracts';
import type { ProductUpdatePriceDto } from '@butler/api-contracts';
import { exactNonNegativeMoney } from '../../../common/money/values.js';
import { sameDecimalValue, type PriceChange } from './product-write.js';

export type PriceFieldKey = 'salePrice' | 'purchasePrice';

export type PriceValuesPatch = { salePrice?: string; purchasePrice?: string | null };

export type NextPrices = PriceValuesPatch;

export type ExpectedPrices = Pick<
  ProductUpdatePriceDto,
  'expectedSalePrice' | 'expectedPurchasePrice'
>;

export type LockedPrices = { salePrice: string; purchasePrice: string | null };

export type PriceUpdatePlan =
  | { kind: 'conflict'; current: LockedPrices }
  | { kind: 'noop' }
  | {
      kind: 'write';
      patch: PriceValuesPatch;
      changes: PriceChange[];
      changedFields: PriceFieldKey[];
    };

const PRICE_FIELDS = [
  {
    key: 'salePrice',
    expectedKey: 'expectedSalePrice',
    target: PRICE_TARGET.SALE,
    label: '零售价',
    setPatch: (patch: PriceValuesPatch, value: string | null) => {
      patch.salePrice = value as string;
    },
  },
  {
    key: 'purchasePrice',
    expectedKey: 'expectedPurchasePrice',
    target: PRICE_TARGET.PURCHASE,
    label: '进货价',
    setPatch: (patch: PriceValuesPatch, value: string | null) => {
      patch.purchasePrice = value;
    },
  },
] as const;

export function normalizeNextPrices(
  dto: Pick<ProductUpdatePriceDto, 'salePrice' | 'purchasePrice'>,
): NextPrices {
  const next: NextPrices = {};
  for (const field of PRICE_FIELDS) {
    const raw = dto[field.key];
    if (raw === undefined) continue;
    field.setPatch(next, raw == null ? null : exactNonNegativeMoney(raw, field.label));
  }
  return next;
}

export function resolvePriceUpdate(input: {
  next: NextPrices;
  expected: ExpectedPrices;
  locked: LockedPrices;
}): PriceUpdatePlan {
  for (const field of PRICE_FIELDS) {
    const expected = input.expected[field.expectedKey];
    if (expected !== undefined && !sameDecimalValue(expected, input.locked[field.key])) {
      return { kind: 'conflict', current: { ...input.locked } };
    }
  }

  const patch: PriceValuesPatch = {};
  const changes: PriceChange[] = [];
  const changedFields: PriceFieldKey[] = [];
  for (const field of PRICE_FIELDS) {
    const to = input.next[field.key];
    const from = input.locked[field.key];
    if (to === undefined || sameDecimalValue(to, from)) continue;
    field.setPatch(patch, to);
    changes.push({ target: field.target, from, to });
    changedFields.push(field.key);
  }

  if (changedFields.length === 0) return { kind: 'noop' };
  return { kind: 'write', patch, changes, changedFields };
}
