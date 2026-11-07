


import { ERR, UNIT_STATUS } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { disabledMessage } from './master-data-name.js';


export type UnitLockDb = { $queryRaw: Prisma.TransactionClient['$queryRaw'] };

export type UnitRefRow = { name: string; status: string };


export function unitRefQuery(unitId: bigint): Prisma.Sql {
  return Prisma.sql`
    SELECT name, status::text AS status FROM units WHERE id = ${unitId} FOR SHARE
  `;
}


export async function lockUnitReference(
  db: UnitLockDb,
  unitId: bigint,
): Promise<UnitRefRow | null> {
  const rows = await db.$queryRaw<UnitRefRow[]>(unitRefQuery(unitId));
  return rows[0] ?? null;
}




export const UNIT_REFERENCE_MISSING_MESSAGE = '所选单位不存在或已被删除，请重新选择';

export function assertUnitUsable(
  unit: UnitRefRow | null,
  opts: { retained?: boolean } = {},
): UnitRefRow {
  if (!unit) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, UNIT_REFERENCE_MISSING_MESSAGE);
  if (unit.status === UNIT_STATUS.DISABLED && opts.retained !== true) {
    throw new BizException(ERR.PRODUCT.UNIT_DISABLED, disabledMessage('单位', unit.name));
  }
  return unit;
}
