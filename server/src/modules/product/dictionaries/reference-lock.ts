import { BRAND_STATUS, ERR, UNIT_STATUS, type ErrorCode } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { disabledMessage } from '../../../common/utils/disabled-message.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

type ReferenceLockDb = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };

type ReferenceRow = { name: string; status: string };

const REFERENCE_TABLE = { brand: 'brands', unit: 'units' } as const;

type ReferenceModel = keyof typeof REFERENCE_TABLE;

async function lockReference(
  db: ReferenceLockDb,
  model: ReferenceModel,
  id: bigint,
): Promise<ReferenceRow | null> {
  const rows = await db.$queryRaw<ReferenceRow[]>(Prisma.sql`
    SELECT name, status::text AS status FROM ${Prisma.raw(REFERENCE_TABLE[model])} WHERE id = ${id} FOR SHARE
  `);
  return rows[0] ?? null;
}

function assertReferenceUsable(
  row: ReferenceRow | null,
  opts: {
    notFoundCode: ErrorCode;
    notFoundMessage: string;
    disabledCode: ErrorCode;
    disabledStatus: string;
    label: string;
    retained?: boolean;
  },
): ReferenceRow {
  if (!row) throw new BizException(opts.notFoundCode, opts.notFoundMessage);
  if (row.status === opts.disabledStatus && opts.retained !== true) {
    throw new BizException(opts.disabledCode, disabledMessage(opts.label, row.name));
  }
  return row;
}

function assertUnitUsable(
  unit: ReferenceRow | null,
  opts: { retained?: boolean } = {},
): ReferenceRow {
  return assertReferenceUsable(unit, {
    notFoundCode: ERR.PRODUCT.UNIT_NOT_FOUND,
    notFoundMessage: '所选单位不存在或已被删除，请重新选择',
    disabledCode: ERR.PRODUCT.UNIT_DISABLED,
    disabledStatus: UNIT_STATUS.DISABLED,
    label: '单位',
    retained: opts.retained,
  });
}

function assertBrandUsable(
  brand: ReferenceRow | null,
  opts: { retained?: boolean } = {},
): ReferenceRow {
  return assertReferenceUsable(brand, {
    notFoundCode: ERR.PRODUCT.BRAND_NOT_FOUND,
    notFoundMessage: '所选品牌不存在',
    disabledCode: ERR.PRODUCT.BRAND_DISABLED,
    disabledStatus: BRAND_STATUS.DISABLED,
    label: '品牌',
    retained: opts.retained,
  });
}

export async function lockBrandRow(
  db: ReferenceLockDb,
  brandId: string | bigint,
  retained = false,
): Promise<void> {
  const brand = await lockReference(db, 'brand', toDbId(brandId));
  assertBrandUsable(brand, { retained });
}

export async function lockUnitRow(
  db: ReferenceLockDb,
  unitId: string | bigint,
  retained = false,
): Promise<string | null> {
  const unit = await lockReference(db, 'unit', toDbId(unitId));
  assertUnitUsable(unit, { retained });
  return unit?.name ?? null;
}

export const CATEGORY_NOT_FOUND_ON_WRITE = {
  code: ERR.PRODUCT.CATEGORY_NOT_FOUND,
  message: '所选分类不存在或已被删除，请重新选择',
};

export async function lockCategoryRow(
  db: ReferenceLockDb,
  categoryId: string | bigint,
): Promise<void> {
  const rows = await db.$queryRaw<Array<{ id: bigint }>>(Prisma.sql`
    SELECT id FROM categories WHERE id = ${toDbId(categoryId)} FOR SHARE
  `);
  if (rows.length === 0) {
    throw new BizException(CATEGORY_NOT_FOUND_ON_WRITE.code, CATEGORY_NOT_FOUND_ON_WRITE.message);
  }
}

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
