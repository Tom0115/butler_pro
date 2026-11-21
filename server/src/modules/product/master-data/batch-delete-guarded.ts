import { Prisma } from '../../../generated/prisma-client/client.js';
import { toWireId } from '../../../common/utils/wire-id.js';

export type BatchDeleteTable = 'brands' | 'units' | 'customers';

export interface BatchDeleteSkipEntry {
  id: number;
  name: string;
  reason: string;
}

export interface BatchDeleteGuardSpec {
  table: BatchDeleteTable;
  ids: readonly bigint[];
  refCheck: (
    tx: Prisma.TransactionClient,
    aliveIds: bigint[],
  ) => Promise<Map<string, string>>;
  deleteRows: (tx: Prisma.TransactionClient, removableIds: bigint[]) => Promise<number>;
}

export interface BatchDeleteGuardOutcome {
  count: number;
  candidates: Array<{ id: number; name: string }>;
  recheckSkipped: BatchDeleteSkipEntry[];
}

export async function lockRecheckDeleteGuarded(
  tx: Prisma.TransactionClient,
  spec: BatchDeleteGuardSpec,
): Promise<BatchDeleteGuardOutcome> {
  const idList = Prisma.join(spec.ids.map((id) => Prisma.sql`${id}::bigint`));
  const locked = await tx.$queryRaw<Array<{ id: bigint; name: string }>>`
    SELECT id, name FROM ${Prisma.raw(spec.table)} WHERE id IN (${idList}) ORDER BY id FOR UPDATE
  `;
  const alive = new Set(locked.map((r) => String(r.id)));
  const vanished: BatchDeleteSkipEntry[] = spec.ids
    .filter((id) => !alive.has(String(id)))
    .map((id) => ({ id: toWireId(id), name: `#${id}`, reason: '不存在或已被删除' }));
  const aliveIds = locked.map((r) => r.id);
  const refMap = aliveIds.length
    ? await spec.refCheck(tx, aliveIds)
    : new Map<string, string>();
  const removable = locked.filter((r) => !refMap.has(String(r.id)));
  const refSkipped: BatchDeleteSkipEntry[] = locked
    .filter((r) => refMap.has(String(r.id)))
    .map((r) => ({ id: toWireId(r.id), name: r.name, reason: refMap.get(String(r.id)) as string }));
  let count = 0;
  if (removable.length > 0) {
    count = await spec.deleteRows(tx, removable.map((r) => r.id));
  }
  return {
    count,
    candidates: removable.map((r) => ({ id: toWireId(r.id), name: r.name })),
    recheckSkipped: [...vanished, ...refSkipped],
  };
}
