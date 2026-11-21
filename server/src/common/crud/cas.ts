import { ERR, type ErrorCode } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';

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
  if (!before) throw new BizException(domain.notFound.code, domain.notFound.message);
  if (before.version !== expectedVersion) {
    throwVersionConflict({
      domain: domain.domain,
      code: domain.conflict.code,
      message: domain.conflict.message,
      currentVersion: before.version,
      expectedVersion,
    });
  }
}

function throwCasMiss(
  still: { version: number } | null,
  domain: CasDomain,
  expectedVersion: number,
): never {
  if (!still) throw new BizException(domain.notFound.code, domain.notFound.message);
  throwVersionConflict({
    domain: domain.domain,
    code: domain.conflict.code,
    message: domain.conflict.message,
    currentVersion: still.version,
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
  if (!still) throw new BizException(args.domain.notFound.code, args.domain.notFound.message);
  if (still.version === args.expectedVersion) {
    throw new BizException(ERR.SYSTEM.DATA_CONFLICT, '删除未生效，请稍后重试');
  }
  throwVersionConflict({
    domain: args.domain.domain,
    code: args.domain.conflict.code,
    message: args.domain.conflict.message,
    currentVersion: still.version,
    expectedVersion: args.expectedVersion,
  });
}

export interface CasUpdateArgs<TBefore extends { version: number }, TRow> {
  domain: CasDomain;
  id: bigint;
  expectedVersion: number;
  loadBefore: () => Promise<TBefore | null>;
  buildPatch: (before: TBefore) => Record<string, unknown>;
  update: (
    where: { id: bigint; version: number },
    data: Record<string, unknown>,
  ) => Promise<TRow[]>;
  reload: () => Promise<{ version: number } | null>;
}

export interface CasUpdateOutcome<TBefore, TRow> {
  before: TBefore;
  row: TBefore | TRow;
  patch: Record<string, unknown>;
  changed: boolean;
}

export async function updateWithCas<TBefore extends { version: number }, TRow>(
  args: CasUpdateArgs<TBefore, TRow>,
): Promise<CasUpdateOutcome<TBefore, TRow>> {
  const before = await args.loadBefore();
  assertCasVersion(before, args.domain, args.expectedVersion);
  const patch = args.buildPatch(before);
  if (Object.keys(patch).length === 0) {
    return { before, row: before, patch, changed: false };
  }
  const rows = await args.update(
    { id: args.id, version: args.expectedVersion },
    { ...patch, version: { increment: 1 } },
  );
  const row = await requireCasRow(rows[0] ?? null, args.reload, args.domain, args.expectedVersion);
  return { before, row, patch, changed: true };
}
