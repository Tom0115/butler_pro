
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { BRAND_STATUS, ERR, UNIT_STATUS, type ErrorCode } from '@butler/api-contracts';

export function disabledMessage(label: string, name: string): string {
  return `${label}「${name}」已停用，请先在${label}管理中启用后再使用`;
}

export type ArchiveLockDb = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };

type ArchiveRefRow = { name: string; status: string };

const REFERENCE_TABLE = { brand: 'brands', unit: 'units' } as const;

type ReferenceModel = keyof typeof REFERENCE_TABLE;

export function archiveRefQuery(model: ReferenceModel, id: bigint): Prisma.Sql {
  return Prisma.sql`
    SELECT name, status::text AS status FROM ${Prisma.raw(REFERENCE_TABLE[model])} WHERE id = ${id} FOR SHARE
  `;
}

export async function lockArchiveReference(
  db: ArchiveLockDb,
  model: ReferenceModel,
  id: bigint,
): Promise<ArchiveRefRow | null> {
  const rows = await db.$queryRaw<ArchiveRefRow[]>(archiveRefQuery(model, id));
  return rows[0] ?? null;
}

export const UNIT_REFERENCE_MISSING_MESSAGE = '所选单位不存在或已被删除，请重新选择';

export function assertArchiveReferenceUsable(
  row: ArchiveRefRow | null,
  opts: {
    notFoundCode: ErrorCode;
    notFoundMessage: string;
    disabledCode: ErrorCode;
    disabledStatus: string;
    label: string;
    retained?: boolean;
  },
): ArchiveRefRow {
  if (!row) throw new BizException(opts.notFoundCode, opts.notFoundMessage);
  if (row.status === opts.disabledStatus && opts.retained !== true) {
    throw new BizException(opts.disabledCode, disabledMessage(opts.label, row.name));
  }
  return row;
}

export function assertUnitUsable(
  unit: ArchiveRefRow | null,
  opts: { retained?: boolean } = {},
): ArchiveRefRow {
  return assertArchiveReferenceUsable(unit, {
    notFoundCode: ERR.PRODUCT.UNIT_NOT_FOUND,
    notFoundMessage: UNIT_REFERENCE_MISSING_MESSAGE,
    disabledCode: ERR.PRODUCT.UNIT_DISABLED,
    disabledStatus: UNIT_STATUS.DISABLED,
    label: '单位',
    retained: opts.retained,
  });
}

export function assertBrandUsable(
  brand: ArchiveRefRow | null,
  opts: { retained?: boolean } = {},
): ArchiveRefRow {
  return assertArchiveReferenceUsable(brand, {
    notFoundCode: ERR.PRODUCT.BRAND_NOT_FOUND,
    notFoundMessage: '所选品牌不存在',
    disabledCode: ERR.PRODUCT.BRAND_DISABLED,
    disabledStatus: BRAND_STATUS.DISABLED,
    label: '品牌',
    retained: opts.retained,
  });
}
