import { BRAND_STATUS, ERR, UNIT_STATUS, type ErrorCode } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { disabledMessage } from '../../../common/utils/disabled-message.js';
import { toDbId } from '../../../common/utils/wire-id.js';

type LockDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

type ReferenceRow = { name: string; status: string | null };

type ReferenceKind = 'brand' | 'unit' | 'category';

type ReferenceNotFound = { code: ErrorCode; message: string };

type ReferenceDisabled = { code: ErrorCode; status: string; label: string };

type ReferenceSpec = {
  table: string;
  select: string;
  notFound: ReferenceNotFound;
  disabled: ReferenceDisabled | null;
};

export const BRAND_NOT_FOUND_ON_WRITE: ReferenceNotFound = {
  code: ERR.DICTIONARY.BRAND_NOT_FOUND,
  message: '所选品牌不存在或已被删除，请重新选择',
};

export const UNIT_NOT_FOUND_ON_WRITE: ReferenceNotFound = {
  code: ERR.DICTIONARY.UNIT_NOT_FOUND,
  message: '所选单位不存在或已被删除，请重新选择',
};

export const CATEGORY_NOT_FOUND_ON_WRITE: ReferenceNotFound = {
  code: ERR.DICTIONARY.CATEGORY_NOT_FOUND,
  message: '所选分类不存在或已被删除，请重新选择',
};

const REFERENCE_SPECS: Record<ReferenceKind, ReferenceSpec> = {
  brand: {
    table: 'brands',
    select: 'name, status::text AS status',
    notFound: BRAND_NOT_FOUND_ON_WRITE,
    disabled: { code: ERR.DICTIONARY.BRAND_DISABLED, status: BRAND_STATUS.DISABLED, label: '品牌' },
  },
  unit: {
    table: 'units',
    select: 'name, status::text AS status',
    notFound: UNIT_NOT_FOUND_ON_WRITE,
    disabled: { code: ERR.DICTIONARY.UNIT_DISABLED, status: UNIT_STATUS.DISABLED, label: '单位' },
  },
  category: {
    table: 'categories',
    select: 'name',
    notFound: CATEGORY_NOT_FOUND_ON_WRITE,
    disabled: null,
  },
};

async function lockReferenceRow(
  db: LockDb,
  kind: ReferenceKind,
  id: bigint,
): Promise<ReferenceRow | null> {
  const spec = REFERENCE_SPECS[kind];
  const rows = await db.$queryRaw<ReferenceRow[]>(Prisma.sql`
    SELECT ${Prisma.raw(spec.select)} FROM ${Prisma.raw(spec.table)} WHERE id = ${id} FOR SHARE
  `);
  return rows[0] ?? null;
}

function assertReferenceUsable(
  kind: ReferenceKind,
  row: ReferenceRow | null,
  retained = false,
): ReferenceRow {
  const spec = REFERENCE_SPECS[kind];
  if (!row) throw new BizException(spec.notFound.code, spec.notFound.message);
  if (spec.disabled && row.status === spec.disabled.status && !retained) {
    throw new BizException(spec.disabled.code, disabledMessage(spec.disabled.label, row.name));
  }
  return row;
}

export async function lockBrandRow(
  db: LockDb,
  brandId: string | bigint,
  retained = false,
): Promise<string> {
  return assertReferenceUsable('brand', await lockReferenceRow(db, 'brand', toDbId(brandId)), retained)
    .name;
}

export async function lockUnitRow(
  db: LockDb,
  unitId: string | bigint,
  retained = false,
): Promise<string> {
  return assertReferenceUsable('unit', await lockReferenceRow(db, 'unit', toDbId(unitId)), retained)
    .name;
}

export async function lockCategoryRow(db: LockDb, categoryId: string | bigint): Promise<void> {
  assertReferenceUsable('category', await lockReferenceRow(db, 'category', toDbId(categoryId)));
}
