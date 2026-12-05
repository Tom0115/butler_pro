import { z } from 'zod';

// ---------------- 常量 ----------------

export const PRODUCT_STATUS = {
  ENABLED: 'enabled',
  DISABLED: 'disabled',
} as const;

export type ProductStatus = (typeof PRODUCT_STATUS)[keyof typeof PRODUCT_STATUS];

export const PRODUCT_STATUS_NAMES: Record<ProductStatus, string> = {
  enabled: '启用',
  disabled: '停用',
};

export const PRODUCT_BATCH_IDS_MAX = 200;

export const PRODUCT_ALIASES_MAX = 20;

export const PRODUCT_SUGGEST_LIMIT_MAX = 50;
export const PRODUCT_SUGGEST_LIMIT_DEFAULT = 20;

export const productStatusSchema = z.enum([PRODUCT_STATUS.ENABLED, PRODUCT_STATUS.DISABLED]);

export const PRODUCT_STOCK_FILTER = {
  IN: 'in',
  ZERO: 'zero',
  NEGATIVE: 'negative',
} as const;

export type ProductStockFilter =
  (typeof PRODUCT_STOCK_FILTER)[keyof typeof PRODUCT_STOCK_FILTER];

export const PRICE_TARGET = { SALE: 'sale', PURCHASE: 'purchase' } as const;

export type PriceTarget = (typeof PRICE_TARGET)[keyof typeof PRICE_TARGET];

export const PRICE_TARGET_NAMES: Record<PriceTarget, string> = { sale: '售价', purchase: '进货价' };

export const PRODUCT_PRICE_HISTORY_LIMIT = 100;

export const PRODUCT_BATCH_DELETE_SKIP_REASON = {
  MISSING: 'missing',
  REFERENCED: 'referenced',
  HAS_STOCK: 'has_stock',
  HAS_RECORDS: 'has_records',
} as const;

export const PRODUCT_BATCH_DELETE_SKIP_REASONS = [
  PRODUCT_BATCH_DELETE_SKIP_REASON.MISSING,
  PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED,
  PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK,
  PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_RECORDS,
] as const;
export type ProductBatchDeleteSkipReason = (typeof PRODUCT_BATCH_DELETE_SKIP_REASONS)[number];

export const PRODUCT_FIELD_LABELS = {
  row: '行号',
  code: '编码',
  name: '商品名称',
  aliases: '别名',
  categoryPath: '分类',
  brandName: '品牌',
  spec: '规格',
  unitName: '单位名称',
  salePrice: '销售价',
  purchasePrice: '进货价',
  initialQty: '期初库存',
  minStock: '库存下限',
  maxStock: '库存上限',
  remark: '备注',
} as const;
