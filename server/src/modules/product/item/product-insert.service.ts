import { Injectable } from '@nestjs/common';
import { BRAND_STATUS, ERR, PRODUCT_STATUS } from '@butler/api-contracts';
import type { ProductStatus } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb, type DbGuardMap } from '../../../common/prisma/guard-db.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { dec, moneyText } from '../../../common/utils/money.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import {
  assertUnitUsable,
  disabledMessage,
  lockUnitReference,
  type UnitLockDb,
} from '../master-data/master-data-shared.js';
import { assertCodeShape, purchasePriceInput, toProductData, type ProductAuditRow } from './product-shared.js';

export interface InsertProductInput {
  code: string;
  name: string;
  aliases: string[];
  spec: string | null;
  categoryId: number | bigint | null;
  brandId: number | bigint | null;
  unitId: number | bigint;
  salePrice: string;
  purchasePrice?: string | null;
  minStock: string | null;
  maxStock: string | null;
  status: ProductStatus;
  remark: string | null;
  initialQty?: string | null;
  creatorId: bigint;
}

export interface InsertProductOptions {

  codeGenerated?: boolean;
}

export interface InsertProductResult extends ProductAuditRow {
  id: bigint;
}

export function productUniqueGuard(code: string): Pick<DbGuardMap, 'uniqueByField'> {
  return {
    uniqueByField: (target) => {
      if (target.includes('dup_key')) {
        return {
          code: ERR.PRODUCT.NAME_DUPLICATED,
          message: '已存在同名同规格的商品，请改规格或品牌以区分',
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

export async function dupConflictError(
  db: Prisma.TransactionClient | PrismaService,
  dupKey: string,
): Promise<BizException> {
  const conflict = await db.product.findUnique({
    where: { dupKey },
    select: {
      id: true,
      code: true,
      name: true,
      spec: true,
      status: true,
      brand: { select: { name: true } },
    },
  });
  if (!conflict) {

    return new BizException(
      ERR.PRODUCT.NAME_DUPLICATED,
      '已存在同名同规格的商品，但那条记录刚被删除，请刷新后重试',
      { uniqueField: 'dup_key' },
    );
  }
  const parts = [conflict.name, conflict.spec, conflict.brand?.name].filter(
    (p): p is string => typeof p === 'string' && p.length > 0,
  );
  const disabledNote =
    conflict.status === PRODUCT_STATUS.DISABLED
      ? '（该商品已停用，请先启用它，或改名以区分）'
      : '，如果是同一件货请直接编辑它';
  return new BizException(
    ERR.PRODUCT.NAME_DUPLICATED,
    `已存在同名同规格商品：编码 ${conflict.code}「${parts.join(' / ')}」${disabledNote}`,
    {
      id: toWireId(conflict.id),
      code: conflict.code,
      name: conflict.name,
      spec: conflict.spec,
      brandName: conflict.brand?.name ?? null,
      status: conflict.status,

      uniqueField: 'dup_key',
    },
  );
}

export async function lockProductBrand(
  db: BrandLockDb,
  brandId: number | bigint,
  retained = false,
): Promise<string | null> {
  const brand = await lockBrandReference(db, BigInt(brandId));
  if (!brand) throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '所选品牌不存在');
  if (brand.status === BRAND_STATUS.DISABLED && !retained) {
    throw new BizException(ERR.PRODUCT.BRAND_DISABLED, disabledMessage('品牌', brand.name));
  }
  return brand.name;
}

export async function lockProductUnit(
  db: UnitLockDb,
  unitId: number | bigint,
  retained = false,
): Promise<string> {
  const unit = await lockUnitReference(db, BigInt(unitId));
  return assertUnitUsable(unit, { retained }).name;
}

export async function lockProductCategory(
  db: CategoryLockDb,
  categoryId: number | bigint,
): Promise<void> {
  const rows = await db.$queryRaw<Array<{ id: bigint }>>`
    SELECT id FROM categories WHERE id = ${BigInt(categoryId)} FOR SHARE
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

@Injectable()
export class ProductInsertService {
  constructor(private readonly inventory: InventoryService) {}

  async insert(
    tx: Prisma.TransactionClient,
    input: InsertProductInput,
    opts: InsertProductOptions,
    operator: JwtUserPayload,
  ): Promise<InsertProductResult> {

    assertCodeShape(input.code, { generated: opts.codeGenerated });

    const initialQty = input.initialQty == null ? null : dec(input.initialQty);
    if (initialQty?.isNegative()) {
      throw new BizException(ERR.VALIDATION.FAILED, '期初库存不能为负');
    }

    if (input.categoryId != null) await lockProductCategory(tx, input.categoryId);

    if (input.brandId != null) await lockProductBrand(tx, input.brandId);

    await lockProductUnit(tx, input.unitId);

    const purchase = purchasePriceInput(input.purchasePrice);

    const data = {
      ...toProductData({
        code: input.code,
        name: input.name,
        aliases: input.aliases,
        spec: input.spec,
        categoryId: input.categoryId ?? null,
        brandId: input.brandId ?? null,
        unitId: input.unitId,
        salePrice: input.salePrice,
        minStock: input.minStock ?? null,
        maxStock: input.maxStock ?? null,
        status: input.status,
        remark: input.remark,
      }),
      ...purchase,
      creatorId: input.creatorId,
    };

    let created: InsertProductResult;
    try {
      created = await guardDb(
        () =>

          tx.product.create({
            data,
            select: {
              id: true,
              code: true,
              name: true,
              spec: true,
              aliases: true,
              categoryId: true,
              brandId: true,
              unitId: true,
              minStock: true,
              maxStock: true,
              salePrice: true,
              purchasePrice: true,
              status: true,
              remark: true,
            },
          }),
        { ...productUniqueGuard(input.code), ...PRODUCT_FK_GUARD },
      );
    } catch (e) {

      if (e instanceof BizException && e.bizCode === ERR.PRODUCT.NAME_DUPLICATED) {
        throw new BizException(ERR.PRODUCT.NAME_DUPLICATED, e.bizMessage, {
          uniqueField: 'dup_key',
          dupKey: data.dupKey,
        });
      }
      throw e;
    }

    if (initialQty?.gt(0)) {
      await this.inventory.initStock(tx, {
        productId: created.id,
        qty: initialQty.toString(),
        operatorId: BigInt(operator.sub),
      });
    }

    await recordPriceHistory(tx, created.id, operator.username, [
      { target: 'sale', from: null, to: input.salePrice },
      { target: 'purchase', from: null, to: purchase.purchasePrice ?? null },
    ]);

    return created;
  }
}

export type BrandLockDb = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };
export type CategoryLockDb = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };
export type BrandRefRow = { name: string; status: string };

export function brandRefQuery(brandId: bigint): Prisma.Sql {
  return Prisma.sql`
    SELECT name, status::text AS status FROM brands WHERE id = ${brandId} FOR SHARE
  `;
}

export async function lockBrandReference(
  db: BrandLockDb,
  brandId: bigint,
): Promise<BrandRefRow | null> {
  const rows = await db.$queryRaw<BrandRefRow[]>(brandRefQuery(brandId));
  return rows[0] ?? null;
}

export interface PriceChange {
  target: 'sale' | 'purchase';
  from: string | null;
  to: string | null;
}

export async function recordPriceHistory(
  tx: Prisma.TransactionClient,
  productId: bigint,
  username: string | null,
  changes: PriceChange[],
): Promise<void> {
  const rows = changes
    .map((c) => ({
      target: c.target,
      from: c.from != null ? moneyText(c.from) : null,
      to: c.to != null ? moneyText(c.to) : null,
    }))
    .filter((c) => c.from !== c.to);
  if (!rows.length) return;
  await tx.productPriceHistory.createMany({
    data: rows.map((c) => ({
      productId,
      target: c.target,
      fromPrice: c.from,
      toPrice: c.to,
      username,
    })),
  });
}
