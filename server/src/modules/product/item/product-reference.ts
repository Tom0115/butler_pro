import { ERR } from '@butler/api-contracts';
import type { CasDomain } from '../../../common/crud/cas.js';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import type { DbGuardMap } from '../../../common/prisma/guard-db.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  assertBrandUsable,
  assertUnitUsable,
  lockArchiveReference,
  type ArchiveLockDb,
} from '../master-data/master-data-shared.js';
import { toDbId } from '../../../common/utils/wire-id.js';

export const PRODUCT_CAS: CasDomain = {
  domain: 'product',
  notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
  conflict: { code: ERR.PRODUCT.VERSION_CONFLICT, message: '该商品已被他人修改，请刷新后重试' },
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

export async function lockProductBrand(
  db: ArchiveLockDb,
  brandId: string | bigint,
  retained = false,
): Promise<void> {
  const brand = await lockArchiveReference(db, 'brand', toDbId(brandId));
  assertBrandUsable(brand, { retained });
}

export async function lockProductUnit(
  db: ArchiveLockDb,
  unitId: string | bigint,
  retained = false,
): Promise<void> {
  const unit = await lockArchiveReference(db, 'unit', toDbId(unitId));
  assertUnitUsable(unit, { retained });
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
    throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '所选分类不存在或已被删除，请重新选择');
  }
}

export const PRODUCT_FK_GUARD = {
  fkByField: (field: string) => {
    if (field.includes('category')) {
      return { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '所选分类不存在或已被删除，请重新选择' };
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

export async function assertUnitExists(
  db: Prisma.TransactionClient | PrismaService,
  unitId: string | bigint,
  retained = false,
): Promise<void> {
  const unit = await db.unit.findUnique({
    where: { id: toDbId(unitId) },
    select: { name: true, status: true },
  });
  assertUnitUsable(unit, { retained });
}
