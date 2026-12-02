import { ERR, SALES_ORDER_STATUS, type ErrorCode, type ProductNotFoundDetails } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { toWireId, toDbId } from '../../common/utils/wire-id.js';
import { formatDate } from '../../common/utils/date.js';
import { CUSTOMER_NOT_FOUND_ON_WRITE } from '../customer/customer-lock.js';
import { lockProductsForEdit } from '../product/item/product-lock.js';

export const PRODUCT_DELETED_ON_WRITE = {
  code: ERR.PRODUCT.NOT_FOUND,
  message: '商品在提交瞬间被删除，请刷新后重新选择该商品',
};

const MESSAGE_LIMIT = 5;

export function productMissingMessage(productId: string): string {
  return `商品 ${productId} 不存在`;
}

export function missingProductIds(
  requestedIds: readonly (string | null | undefined)[],
  foundIds: readonly bigint[],
): string[] {
  const found = new Set(foundIds.map((id) => toWireId(id)));
  const requested = requestedIds.filter((id): id is string => id != null);
  return [...new Set(requested)].filter((id) => !found.has(id)).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
}

export function assertProductsPresent(
  requestedIds: readonly (string | null | undefined)[],
  foundIds: readonly bigint[],
): void {
  const missing = missingProductIds(requestedIds, foundIds);
  if (missing.length === 0) return;
  const shown = missing.slice(0, MESSAGE_LIMIT).join('、');
  throw new BizException(ERR.PRODUCT.NOT_FOUND, productMissingMessage(shown), {
    missingProductIds: missing,
  } satisfies ProductNotFoundDetails);
}

export const LINE_PRICE_INCONSISTENT = { code: ERR.VALIDATION.FAILED, message: '折前价、折扣率、折后价不一致' };
export const CUSTOM_PRODUCT_UNIT_REQUIRED = { code: ERR.VALIDATION.FAILED, message: '自定义商品需填写单位' };

export const SALE_ITEM_PRODUCT_DUPLICATED = {
  code: ERR.ORDER.ITEM_PRODUCT_DUPLICATED,
  message: '明细中存在重复商品，请合并同商品行',
};

const DUP_NAME_LIMIT = 5;

export type DuplicateProductDetail = {
  productId: string;
  name: string;
  spec: string | null;
  indices: number[];
};

function formatProductLabel(name: string, spec?: string | null): string {
  const s = spec?.trim();
  return s ? `${name}（${s}）` : name;
}

export function saleItemDupMessage(dupNames: string[]): string {
  const shown = dupNames.slice(0, DUP_NAME_LIMIT).join('、');
  return `明细中存在重复商品（${shown}），请合并同商品行`;
}

export function assertNoDuplicateProducts(
  items: ReadonlyArray<{ productId?: string | null }>,
  byId: ReadonlyMap<bigint, { name: string; spec?: string | null }>,
): void {
  const groups = new Map<string, number[]>();
  items.forEach((item, idx) => {
    if (item.productId == null) return;
    const list = groups.get(item.productId);
    if (list) list.push(idx);
    else groups.set(item.productId, [idx]);
  });
  const dups: DuplicateProductDetail[] = [];
  for (const [productId, indices] of groups) {
    if (indices.length < 2) continue;
    const info = byId.get(toDbId(productId));
    dups.push({
      productId,
      name: info?.name ?? productId,
      spec: info?.spec?.trim() || null,
      indices,
    });
  }
  if (dups.length > 0) {
    const labels = dups.map((d) => formatProductLabel(d.name, d.spec));
    throw new BizException(SALE_ITEM_PRODUCT_DUPLICATED.code, saleItemDupMessage(labels), dups);
  }
}

export const ORDER_VERSION_CONFLICT = {
  code: ERR.ORDER.VERSION_CONFLICT,
  message: '单据已被他人修改，请刷新后重试',
};

export function saleFkGuard(context: string, notFound?: { code: ErrorCode; message: string }) {
  return {
    fkByField: (field: string) => {
      if (field.includes('product')) return PRODUCT_DELETED_ON_WRITE;
      if (field.includes('customer')) {
        return CUSTOMER_NOT_FOUND_ON_WRITE;
      }
      if (field.includes('creator') || field.includes('operator') || field.includes('user')) {
        return { code: ERR.SYSTEM.USER_NOT_FOUND, message: '操作账号不存在，请重新登录' };
      }
      if (field.includes('sales_order')) {
        return {
          code: ERR.ORDER.NOT_FOUND,
          message: '原销售单不存在或已被删除；原单仅为可选带数，可直接不关联原单重新提交',
        };
      }
      return undefined;
    },
    uniqueByField: (target: string) => {
      if (target.includes('order_product') || target.includes('return_product')) {
        return SALE_ITEM_PRODUCT_DUPLICATED;
      }
      return undefined;
    },
    fk: PRODUCT_DELETED_ON_WRITE,
    context,
    notFound,
  };
}

export function isCompletedSalesOrder(status: string): boolean {
  return status === SALES_ORDER_STATUS.COMPLETED;
}

const SCOPES = {
  sales_orders: 'XS',
  sale_return_orders: 'TH',
} as const;

type OrderNoTable = keyof typeof SCOPES;

function pad(n: number): string {
  return String(n).padStart(4, '0');
}

export async function nextOrderNo(
  db: { $queryRaw: Prisma.TransactionClient['$queryRaw'] },
  table: OrderNoTable,
): Promise<string> {
  const scope = SCOPES[table];
  const day = formatDate();
  const rows = await db.$queryRaw<Array<{ seq: number }>>`
    INSERT INTO order_no_counters (scope, day, seq)
    VALUES (${scope}, ${day}::date, 1)
    ON CONFLICT (scope, day)
    DO UPDATE SET seq = order_no_counters.seq + 1
    RETURNING seq
  `;
  const seq = rows[0]?.seq;
  if (seq == null) {
    throw new Error(`单号计数器未返回序号（scope=${scope} day=${day}）`);
  }
  return `${scope}${day.replace(/-/g, '')}-${pad(seq)}`;
}

export async function lockSaleProducts(
  tx: Prisma.TransactionClient,
  ...groups: Array<ReadonlyArray<{ productId: string | bigint | null }>>
): Promise<void> {
  const ids = new Set<bigint>();
  for (const group of groups) for (const item of group) if (item.productId != null) ids.add(toDbId(item.productId));
  await lockProductsForEdit(tx, ids);
}
