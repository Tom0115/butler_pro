import { ERR } from '@butler/api-contracts';
import type { CasDomain } from '../../../common/crud/cas.js';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import type { DbGuardMap } from '../../../common/prisma/guard-db.js';
import { toDbId } from '../../../common/utils/wire-id.js';

export const PRODUCT_NOT_FOUND = { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' };
export const PRODUCT_VERSION_CONFLICT = {
  code: ERR.PRODUCT.VERSION_CONFLICT,
  message: '该商品已被他人修改，请刷新后重试',
};

const PRODUCT_CATEGORY_MISSING = {
  code: ERR.PRODUCT.CATEGORY_NOT_FOUND,
  message: '所选分类不存在或已被删除，请重新选择',
} as const;

export const PRODUCT_CAS: CasDomain = {
  domain: 'product',
  notFound: PRODUCT_NOT_FOUND,
  conflict: PRODUCT_VERSION_CONFLICT,
};

export function productUniqueGuard(code: string): Pick<DbGuardMap, 'uniqueByField'> {
  return {
    uniqueByField: (target) => {
      if (target.includes('dup_key')) {
        return {
          code: ERR.PRODUCT.NAME_DUPLICATED,
          message: '商品已存在（名称+规格+品牌相同）；若属已停用的商品，请在商品管理中取消「隐藏停用商品」后启用',
          details: { uniqueField: 'dup_key' },
        };
      }
      if (target.includes('code')) {
        return {
          code: ERR.PRODUCT.CODE_EXISTS,
          message: `商品编码"${code}"已存在`,
          details: { uniqueField: 'code' },
        };
      }

      return {
        code: ERR.PRODUCT.CODE_EXISTS,
        message: '商品编码或「名称+规格+品牌」与已有商品冲突，请核对后再提交',
      };
    },
  };
}

type CategoryLockDb = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };

export async function lockProductCategory(
  db: CategoryLockDb,
  categoryId: string | bigint,
): Promise<void> {
  const rows = await db.$queryRaw<Array<{ id: bigint }>>`
    SELECT id FROM categories WHERE id = ${toDbId(categoryId)} FOR SHARE
  `;
  if (rows.length === 0) {
    throw new BizException(PRODUCT_CATEGORY_MISSING.code, PRODUCT_CATEGORY_MISSING.message);
  }
}

export const PRODUCT_FK_GUARD = {
  fkByField: (field: string) => {
    if (field.includes('category')) {
      return PRODUCT_CATEGORY_MISSING;
    }
    if (field.includes('brand')) {
      return { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '所选品牌不存在或已被删除，请重新选择' };
    }
    if (field.includes('unit')) {
      return { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '所选单位不存在或已被删除，请重新选择' };
    }
    return undefined;
  },
  fk: {
    code: ERR.PRODUCT.UNIT_NOT_FOUND,
    message: '所选单位/分类/品牌不存在或已被删除，请刷新后重试',
  },
} satisfies Pick<DbGuardMap, 'fk' | 'fkByField'>;
