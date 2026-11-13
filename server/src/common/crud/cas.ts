import { ERR, type ErrorCode } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { metrics } from '../metrics/metrics.js';

export interface CasDomain {
  domain: string;
  notFound: { code: ErrorCode; message: string };
  conflict: { code: ErrorCode; message: string };
}

export async function requireCasRow<TRow>(
  row: TRow | null,
  reload: () => Promise<{ version: number } | null>,
  dom: CasDomain,
  expectedVersion: number,
): Promise<TRow> {
  if (row) return row;
  const still = await reload();
  return throwCasMiss(still, dom, expectedVersion);
}

export function assertCasVersion<T extends { version: number }>(
  before: T | null,
  dom: CasDomain,
  expectedVersion: number,
): asserts before is T {
  if (!before) throw new BizException(dom.notFound.code, dom.notFound.message);
  if (before.version !== expectedVersion) {
    throwVersionConflict({
      domain: dom.domain,
      code: dom.conflict.code,
      message: dom.conflict.message,
      currentVersion: before.version,
      expectedVersion,
    });
  }
}

function throwCasMiss(
  still: { version: number } | null,
  dom: CasDomain,
  expectedVersion: number,
): never {
  if (!still) throw new BizException(dom.notFound.code, dom.notFound.message);
  throwVersionConflict({
    domain: dom.domain,
    code: dom.conflict.code,
    message: dom.conflict.message,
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
  metrics.inc('version_conflict_total', { domain: spec.domain });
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
