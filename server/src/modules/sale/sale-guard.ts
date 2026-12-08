import {
  ERR,
  formatProductLabel,
  PRODUCT_STATUS,
  SALE_DOC_STATUS,
  SALE_ITEM_KIND,
  type ErrorCode,
  type ProductDisabledDetails,
  type ProductNotFoundDetails,
} from '@butler/api-contracts';
import type { CasDomain } from '../../common/crud/cas.js';
import type { WriteTxOptions } from '../../common/db/write-tx.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { compareDbId, toWireId } from '../../common/utils/wire-id.js';
import { CUSTOMER_NOT_FOUND_ON_WRITE } from '../customer/customer-lock.js';

const MESSAGE_LIMIT = 5;

export type SaleGuardError = {
  readonly code: ErrorCode;
  readonly message: string;
};

export const SALE_ORDER_NOT_FOUND: SaleGuardError = {
  code: ERR.SALE.ORDER_NOT_FOUND,
  message: '销售单不存在或已被删除',
};

export const SALE_ORDER_VERSION_CONFLICT: SaleGuardError = {
  code: ERR.SALE.ORDER_VERSION_CONFLICT,
  message: '单据已被他人修改，请刷新后重试',
};

export const SALE_ORDER_CAS: CasDomain = {
  domain: 'salesOrder',
  notFound: SALE_ORDER_NOT_FOUND,
  conflict: SALE_ORDER_VERSION_CONFLICT,
};

export const SALE_RETURN_NOT_FOUND: SaleGuardError = {
  code: ERR.SALE.RETURN_NOT_FOUND,
  message: '退货单不存在或已被删除',
};

export const SALE_RETURN_VERSION_CONFLICT: SaleGuardError = {
  code: ERR.SALE.RETURN_VERSION_CONFLICT,
  message: '单据已被他人修改，请刷新后重试',
};

export const SALE_RETURN_CAS: CasDomain = {
  domain: 'saleReturnOrder',
  notFound: SALE_RETURN_NOT_FOUND,
  conflict: SALE_RETURN_VERSION_CONFLICT,
};

export const PRODUCT_DELETED_ON_WRITE: SaleGuardError = {
  code: ERR.PRODUCT.NOT_FOUND,
  message: '商品在提交瞬间被删除，请刷新后重新选择该商品',
};

export const SALE_ITEM_PRODUCT_DUPLICATED: SaleGuardError = {
  code: ERR.SALE.ITEM_PRODUCT_DUPLICATED,
  message: '明细中存在重复商品，请合并同商品行',
};

const USER_NOT_FOUND_ON_WRITE: SaleGuardError = {
  code: ERR.SYSTEM.USER_NOT_FOUND,
  message: '操作账号不存在，请重新登录',
};

const SOURCE_ORDER_NOT_FOUND_ON_RETURN: SaleGuardError = {
  code: ERR.SALE.ORDER_NOT_FOUND,
  message: '原销售单不存在或已被删除；原单仅为可选带数，可直接不关联原单重新提交',
};

const UNKNOWN_FK_ON_WRITE: SaleGuardError = {
  code: ERR.SYSTEM.DATA_CONFLICT,
  message: '关联数据不存在或已被变更，请刷新后重试',
};

const DOC_NO_CONFLICT_ON_WRITE: SaleGuardError = {
  code: ERR.SYSTEM.DATA_CONFLICT,
  message: '单号生成冲突，请稍后重试',
};

type ConstraintRule = {
  readonly match: RegExp;
  readonly error: SaleGuardError;
};

const COMMON_FK_RULES: readonly ConstraintRule[] = [
  { match: /(?:^|_)product(?:_id)?(?:_|$)|productId/i, error: PRODUCT_DELETED_ON_WRITE },
  { match: /(?:^|_)customer(?:_id)?(?:_|$)|customerId/i, error: CUSTOMER_NOT_FOUND_ON_WRITE },
  {
    match: /(?:^|_)(?:creator|operator|user)(?:_id)?(?:_|$)|(?:creator|operator|user)Id/i,
    error: USER_NOT_FOUND_ON_WRITE,
  },
];

const ORDER_FK_RULES: readonly ConstraintRule[] = [
  ...COMMON_FK_RULES,
  { match: /sales_order_id|salesOrderId/i, error: SALE_ORDER_NOT_FOUND },
];

const RETURN_FK_RULES: readonly ConstraintRule[] = [
  ...COMMON_FK_RULES,
  { match: /sales_order_id|salesOrderId/i, error: SOURCE_ORDER_NOT_FOUND_ON_RETURN },
  { match: /return_order_id|returnOrderId/i, error: SALE_RETURN_NOT_FOUND },
];

const ORDER_UNIQUE_RULES: readonly ConstraintRule[] = [
  {
    match: /order_product|sales_order_id,product_id|salesOrderId,productId/i,
    error: SALE_ITEM_PRODUCT_DUPLICATED,
  },
  { match: /order_no|orderNo/i, error: DOC_NO_CONFLICT_ON_WRITE },
];

const RETURN_UNIQUE_RULES: readonly ConstraintRule[] = [
  {
    match: /return_product|return_order_id,product_id|returnOrderId,productId/i,
    error: SALE_ITEM_PRODUCT_DUPLICATED,
  },
  { match: /return_no|returnNo/i, error: DOC_NO_CONFLICT_ON_WRITE },
];

function matchConstraint(
  value: string,
  rules: readonly ConstraintRule[],
): SaleGuardError | undefined {
  for (const rule of rules) {
    if (rule.match.test(value)) return rule.error;
  }
  return undefined;
}

function buildSaleWriteGuard(
  context: string,
  fkRules: readonly ConstraintRule[],
  uniqueRules: readonly ConstraintRule[],
): WriteTxOptions {
  return {
    context,
    fkByField: (field) => matchConstraint(field, fkRules),
    fk: UNKNOWN_FK_ON_WRITE,
    uniqueByField: (target) => matchConstraint(target, uniqueRules),
  };
}

export function saleOrderWriteGuard(context: string): WriteTxOptions {
  return buildSaleWriteGuard(context, ORDER_FK_RULES, ORDER_UNIQUE_RULES);
}

export function saleReturnWriteGuard(context: string): WriteTxOptions {
  return buildSaleWriteGuard(context, RETURN_FK_RULES, RETURN_UNIQUE_RULES);
}

export function isCompletedSaleDoc(status: string): boolean {
  return status === SALE_DOC_STATUS.COMPLETED;
}

export function assertSaleDocActive(status: string, err: SaleGuardError): void {
  if (!isCompletedSaleDoc(status)) {
    throw new BizException(err.code, err.message);
  }
}

export function diffAddedProductIds(
  oldItems: ReadonlyArray<{ productId: bigint | null }>,
  newProductIds: readonly bigint[],
): bigint[] {
  const retained = new Set<bigint>();
  for (const item of oldItems) {
    if (item.productId !== null) retained.add(item.productId);
  }
  const added = new Set<bigint>();
  for (const id of newProductIds) {
    if (!retained.has(id)) added.add(id);
  }
  return [...added];
}

export type SaleProductLabelView = {
  name: string;
  code?: string | null;
  spec?: string | null;
  brandName?: string | null;
};

export type SaleProductGuardView = SaleProductLabelView & {
  id: bigint;
  status: string;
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

function formatLimitedList(items: readonly string[]): string {
  return items.slice(0, MESSAGE_LIMIT).join('、');
}

export function findMissingProductIds(
  requestedIds: readonly bigint[],
  found: ReadonlySet<bigint> | ReadonlyMap<bigint, unknown>,
): bigint[] {
  const missing = new Set<bigint>();
  for (const id of requestedIds) {
    if (!found.has(id)) missing.add(id);
  }
  return [...missing].sort(compareDbId);
}

export function assertProductsPresent(
  requestedIds: readonly bigint[],
  found: ReadonlySet<bigint> | ReadonlyMap<bigint, unknown>,
): void {
  const missing = findMissingProductIds(requestedIds, found);
  if (missing.length === 0) return;
  const wireIds = missing.map(toWireId);
  throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${formatLimitedList(wireIds)} 不存在`, {
    missingProductIds: wireIds,
  } satisfies ProductNotFoundDetails);
}

export function assertNoDuplicateProducts(
  items: ReadonlyArray<SaleItemKindRef>,
  byId: ReadonlyMap<bigint, SaleProductLabelView>,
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
    const name = info?.name ?? productId;
    dups.push({
      productId,
      name,
      spec: info?.spec?.trim() || null,
      indices,
    });
    labels.push(
      formatProductLabel({
        name,
        code: info?.code,
        spec: info?.spec,
        brandName: info?.brandName,
      }),
    );
  }
  if (dups.length === 0) return;
  throw new BizException(
    SALE_ITEM_PRODUCT_DUPLICATED.code,
    `明细中存在重复商品（${formatLimitedList(labels)}），请合并同商品行`,
    dups,
  );
}

export function assertProductsSellable(
  targetIds: readonly bigint[],
  byId: ReadonlyMap<bigint, SaleProductGuardView>,
): void {
  if (targetIds.length === 0) return;
  const orderedIds = [...new Set(targetIds)].sort(compareDbId);
  const disabled: SaleProductGuardView[] = [];
  for (const id of orderedIds) {
    const product = byId.get(id);
    if (product && product.status === PRODUCT_STATUS.DISABLED) {
      disabled.push(product);
    }
  }
  if (disabled.length === 0) return;
  const labels = disabled.map((p) =>
    formatProductLabel({
      name: p.name,
      code: p.code,
      spec: p.spec,
      brandName: p.brandName,
    }),
  );
  throw new BizException(
    ERR.PRODUCT.DISABLED,
    `商品 ${formatLimitedList(labels)} 已停售，请启用后再开单或移除对应行`,
    { disabledProductIds: disabled.map((p) => toWireId(p.id)) } satisfies ProductDisabledDetails,
  );
}
