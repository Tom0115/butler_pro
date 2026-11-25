import { ERR, type ErrorCode } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger/logger.js';

export interface CasDomain {
  domain: string;
  notFound: { code: ErrorCode; message: string };
  conflict: { code: ErrorCode; message: string };
}

export async function requireCasRow<TRow>(
  row: TRow | null,
  reload: () => Promise<{ version: number } | null>,
  domain: CasDomain,
  expectedVersion: number,
): Promise<TRow> {
  if (row) return row;
  const still = await reload();
  return throwCasMiss(still, domain, expectedVersion);
}

export function assertCasVersion<T extends { version: number }>(
  before: T | null,
  domain: CasDomain,
  expectedVersion: number,
): asserts before is T {
  if (!before || before.version !== expectedVersion) {
    throwCasMiss(before, domain, expectedVersion);
  }
}

function throwCasMiss(
  currentRow: { version: number } | null,
  domain: CasDomain,
  expectedVersion: number,
): never {
  if (!currentRow) throw new BizException(domain.notFound.code, domain.notFound.message);
  throwVersionConflict({
    domain: domain.domain,
    code: domain.conflict.code,
    message: domain.conflict.message,
    currentVersion: currentRow.version,
    expectedVersion,
  });
}

export interface VersionConflictSpec {
  domain: string;
  code: ErrorCode;
  message: string;
  currentVersion: number;
  expectedVersion: number;
}

export function throwVersionConflict(spec: VersionConflictSpec): never {
  throw new BizException(spec.code, spec.message, {
    currentVersion: spec.currentVersion,
    expectedVersion: spec.expectedVersion,
  });
}

export async function casDelete(args: {
  count: number;
  domain: CasDomain;
  expectedVersion: number;
  reload: () => Promise<{ version: number } | null>;
}): Promise<void> {
  if (args.count > 0) return;
  const still = await args.reload();
  if (!still) throwCasMiss(null, args.domain, args.expectedVersion);
  if (still.version === args.expectedVersion) {
    logger.warn(
      `casDelete 异常分支：版本未变但删除 0 行（domain=${args.domain.domain} expectedVersion=${args.expectedVersion} count=${args.count}）`,
    );
    throw new BizException(ERR.SYSTEM.DATA_CONFLICT, '删除未生效，请稍后重试', {
      domain: args.domain.domain,
      currentVersion: still.version,
      expectedVersion: args.expectedVersion,
    });
  }
  throwVersionConflict({
    domain: args.domain.domain,
    code: args.domain.conflict.code,
    message: args.domain.conflict.message,
    currentVersion: still.version,
    expectedVersion: args.expectedVersion,
  });
}

export type CasPatch<TMutation extends object> = Omit<TMutation, 'version'>;

export function changedKeys<TField extends PropertyKey>(
  fields: readonly TField[],
  dto: { [K in TField]?: unknown },
  before: { [K in TField]?: unknown },
): Set<TField> {
  return new Set(fields.filter((key) => dto[key] !== undefined && dto[key] !== before[key]));
}

export interface CasUpdateArgs<TBefore extends { version: number }, TPatch extends object, TRow> {
  domain: CasDomain;
  id: bigint;
  expectedVersion: number;
  loadBefore: () => Promise<TBefore | null>;
  buildPatch: (before: TBefore) => TPatch;
  update: (
    where: { id: bigint; version: number },
    data: TPatch & { version: { increment: number } },
  ) => Promise<TRow[]>;
  reload: () => Promise<{ version: number } | null>;
}

export type CasUpdateOutcome<TBefore extends { version: number }, TPatch extends object, TRow> =
  | { changed: false; before: TBefore; patch: TPatch }
  | { changed: true; before: TBefore; row: TRow; patch: TPatch };

export async function updateWithCas<TBefore extends { version: number }, TPatch extends object, TRow>(
  args: CasUpdateArgs<TBefore, TPatch, TRow>,
): Promise<CasUpdateOutcome<TBefore, TPatch, TRow>> {
  const before = await args.loadBefore();
  assertCasVersion(before, args.domain, args.expectedVersion);
  const patch = args.buildPatch(before);
  if ('version' in patch) throw new Error('buildPatch 禁止返回 version 键');
  if (Object.keys(patch).length === 0) {
    return { changed: false, before, patch };
  }
  const rows = await args.update(
    { id: args.id, version: args.expectedVersion },
    { ...patch, version: { increment: 1 } },
  );
  const row = await requireCasRow(rows[0] ?? null, args.reload, args.domain, args.expectedVersion);
  return { changed: true, before, row, patch };
}

export function casAuditDetail(
  before: object,
  row: object,
  changed: readonly string[],
): { changed: string[]; before: Record<string, unknown>; after: Record<string, unknown> } {
  const beforeSnap: Record<string, unknown> = {};
  const afterSnap: Record<string, unknown> = {};
  const beforeRow = before as Record<string, unknown>;
  const afterRow = row as Record<string, unknown>;
  for (const key of changed) {
    beforeSnap[key] = beforeRow[key];
    afterSnap[key] = afterRow[key];
  }
  return { changed: [...changed], before: beforeSnap, after: afterSnap };
}
