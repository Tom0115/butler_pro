import { ERR, PRODUCT_BATCH_DELETE_SKIP_REASON, type ProductBatchDeleteSkipReason } from '@butler/api-contracts';
import { BizException } from '../../../common/exceptions/biz.exception.js';

type ProductDeleteBlock = Exclude<
  ProductBatchDeleteSkipReason,
  typeof PRODUCT_BATCH_DELETE_SKIP_REASON.MISSING
>;

interface ProductDeleteFacts {
  hasStock: boolean;
  recordCount: number;
  refCount: number;
}

export function classifyProductDeleteBlock(facts: ProductDeleteFacts): ProductDeleteBlock | null {
  if (facts.refCount > 0) return PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED;
  if (facts.hasStock) return PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK;
  if (facts.recordCount > 0) return PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_RECORDS;
  return null;
}

type ProductBlockReason = 'unit' | 'delete';

interface ProductBlockFacts {
  qty: string | null;
  recordCount: number;
  refCount: number;
}

export function assertProductNotBlocked(
  block: ProductDeleteBlock | null,
  facts: ProductBlockFacts,
  reason: ProductBlockReason,
): void {
  if (block === null) return;
  const { qty, recordCount, refCount } = facts;
  const details = { qty, recordCount, refCount };
  if (reason === 'unit') {
    if (block === PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED) {
      throw new BizException(
        ERR.PRODUCT.IN_USE,
        `商品已被 ${refCount} 条单据明细引用（含未完成的销售、退货单），单位不可修改；请先处理相关单据，或新建商品`,
        details,
      );
    }
    if (block === PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK) {
      throw new BizException(
        ERR.PRODUCT.HAS_STOCK,
        `商品仍有库存（${qty}），单位不可修改；请先将库存调整清零，或新建商品`,
        details,
      );
    }
    throw new BizException(
      ERR.PRODUCT.HAS_RECORDS,
      `商品无库存但有 ${recordCount} 条出入库流水，单位不可修改；请新建商品`,
      details,
    );
  }
  if (block === PRODUCT_BATCH_DELETE_SKIP_REASON.REFERENCED) {
    throw new BizException(
      ERR.PRODUCT.IN_USE,
      `商品已被 ${refCount} 条单据明细引用（销售/退货），不可删除；可停用`,
      details,
    );
  }
  if (block === PRODUCT_BATCH_DELETE_SKIP_REASON.HAS_STOCK) {
    throw new BizException(
      ERR.PRODUCT.HAS_STOCK,
      `商品仍有库存（${qty ?? '0'}），不可删除；请先将库存调整清零；清零后若仍有历史流水，请改用「停用」`,
      details,
    );
  }
  throw new BizException(
    ERR.PRODUCT.HAS_RECORDS,
    `商品无库存但有 ${recordCount} 条出入库流水，不可删除；如需停售请改用「停用」`,
    details,
  );
}
