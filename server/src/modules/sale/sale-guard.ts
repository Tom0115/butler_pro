import {
  ERR,
  formatProductLabel,
  PRODUCT_STATUS,
  SALE_DOC_STATUS,
  SALE_ITEM_KIND,
  type ErrorCode,
  type ProductDisabledDetails,
  type ProductNotFoundDetails,
  type SaleItemInput,
} from '@butler/api-contracts';
import type { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { toDbId, toWireId } from '../../common/utils/wire-id.js';
import {
  assertCustomerEnabled,
  CUSTOMER_NOT_FOUND_ON_WRITE,
  lockCustomerRow,
} from '../customer/customer-lock.js';
import type { CasDomain } from '../../common/crud/cas.js';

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

export const SALE_ITEM_PRODUCT_DUPLICATED = {
  code: ERR.SALE.ITEM_PRODUCT_DUPLICATED,
  message: '明细中存在重复商品，请合并同商品行',
};

export type DuplicateProductDetail = {
  productId: string;
  name: string;
  spec: string | null;
  indices: number[];
};

export type SaleItemKindRef =
  | { kind: typeof SALE_ITEM_KIND.STANDARD; productId: bigint }
  | { kind: typeof SALE_ITEM_KIND.CUSTOM };

export function assertNoDuplicateProducts(
  items: ReadonlyArray<SaleItemKindRef>,
  byId: ReadonlyMap<
    bigint,
    { name: string; code?: string | null; spec?: string | null; brandName?: string | null }
  >,
): void {
  const groups = new Map<bigint, number[]>();
  items.forEach((item, idx) => {
    if (item.kind !== SALE_ITEM_KIND.STANDARD) return;
    const list = groups.get(item.productId);
    if (list) list.push(idx);
    else groups.set(item.productId, [idx]);
  });
  const dups: DuplicateProductDetail[] = [];
  const labels: string[] = [];
  for (const [id, indices] of groups) {
    if (indices.length < 2) continue;
    const productId = toWireId(id);
    const info = byId.get(id);
    dups.push({
      productId,
      name: info?.name ?? productId,
      spec: info?.spec?.trim() || null,
      indices,
    });
    labels.push(
      formatProductLabel({
        name: info?.name ?? productId,
        code: info?.code,
        spec: info?.spec,
        brandName: info?.brandName,
      }),
    );
  }
  if (dups.length > 0) {
    const shown = labels.slice(0, MESSAGE_LIMIT).join('、');
    throw new BizException(
      SALE_ITEM_PRODUCT_DUPLICATED.code,
      `明细中存在重复商品（${shown}），请合并同商品行`,
      dups,
    );
  }
}

export function standardProductDbIds(items: ReadonlyArray<SaleItemInput>): bigint[] {
  const ids = new Set<bigint>();
  for (const item of items) {
    if (item.kind === SALE_ITEM_KIND.STANDARD) ids.add(toDbId(item.productId));
  }
  return [...ids];
}

export async function assertSaleProductsEnabled(
  tx: Pick<Prisma.TransactionClient, 'product'>,
  productIds: readonly bigint[],
): Promise<void> {
  if (productIds.length === 0) return;
  const disabled = await tx.product.findMany({
    where: { id: { in: [...productIds] }, status: PRODUCT_STATUS.DISABLED },
    select: { id: true, name: true, code: true, spec: true, brand: { select: { name: true } } },
  });
  if (disabled.length === 0) return;
  const shown = disabled
    .slice(0, MESSAGE_LIMIT)
    .map((p) =>
      formatProductLabel({ name: p.name, code: p.code, spec: p.spec, brandName: p.brand?.name ?? null }),
    )
    .join('、');
  throw new BizException(
    ERR.PRODUCT.DISABLED,
    `商品 ${shown} 已停售，请启用后再开单或移除对应行`,
    { disabledProductIds: disabled.map((p) => toWireId(p.id)) } satisfies ProductDisabledDetails,
  );
}

export async function assertNewProductsSellable(
  tx: Pick<Prisma.TransactionClient, 'product'>,
  oldItems: ReadonlyArray<{ productId: bigint | null }>,
  newItems: ReadonlyArray<SaleItemInput>,
): Promise<void> {
  const retainedProductIds = new Set(
    oldItems.flatMap((i) => (i.productId == null ? [] : [i.productId])),
  );
  const newProductIds = standardProductDbIds(newItems).filter(
    (id) => !retainedProductIds.has(id),
  );
  await assertSaleProductsEnabled(tx, newProductIds);
}

export async function assertSaleCustomerUsable(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  customerId: bigint | null,
): Promise<void> {
  if (customerId === null) return;
  const row = await lockCustomerRow(tx, customerId);
  assertCustomerEnabled(row);
}

export const SALE_ORDER_VERSION_CONFLICT = {
  code: ERR.SALE.ORDER_VERSION_CONFLICT,
  message: '单据已被他人修改，请刷新后重试',
};

export const SALE_RETURN_VERSION_CONFLICT = {
  code: ERR.SALE.RETURN_VERSION_CONFLICT,
  message: '单据已被他人修改，请刷新后重试',
};

export const SALE_ORDER_NOT_FOUND = { code: ERR.SALE.ORDER_NOT_FOUND, message: '销售单不存在或已被删除' };

export const SALE_RETURN_NOT_FOUND = { code: ERR.SALE.RETURN_NOT_FOUND, message: '退货单不存在或已被删除' };

export const SALE_ORDER_CAS: CasDomain = {
  domain: 'salesOrder',
  notFound: SALE_ORDER_NOT_FOUND,
  conflict: SALE_ORDER_VERSION_CONFLICT,
};

export function isCompletedSalesOrder(status: string): boolean {
  return status === SALE_DOC_STATUS.COMPLETED;
}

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
          code: ERR.SALE.ORDER_NOT_FOUND,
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
