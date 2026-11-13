import { ERR } from '@butler/api-contracts';
import { BizException } from '../../../common/exceptions/biz.exception.js';

export type ProductDeleteBlock = 'referenced' | 'has_stock' | 'has_records';

export interface ProductDeleteFacts {
  hasStock: boolean;
  recordCount: number;
  refCount: number;
}

export function classifyProductDeleteBlock(facts: ProductDeleteFacts): ProductDeleteBlock | null {
  if (facts.refCount > 0) return 'referenced';
  if (facts.hasStock) return 'has_stock';
  if (facts.recordCount > 0) return 'has_records';
  return null;
}

export type ProductBlockReason = 'unit' | 'delete';

export interface ProductBlockFacts {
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
    if (block === 'referenced') {
      throw new BizException(
        ERR.PRODUCT.IN_USE,
        `商品已被 ${refCount} 条单据明细引用（含草稿/未完成的销售、采购、退货单），单位不可修改；请先处理相关单据，或新建商品`,
        details,
      );
    }
    if (block === 'has_stock') {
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
  if (block === 'referenced') {
    throw new BizException(
      ERR.PRODUCT.IN_USE,
      `商品已被 ${refCount} 条单据明细引用（销售/进货/退货），不可删除；可停用`,
      details,
    );
  }
  if (block === 'has_stock') {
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
