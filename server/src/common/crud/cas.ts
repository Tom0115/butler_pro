import type { ErrorCode } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { metrics } from '../metrics/metrics.js';





export interface CasMissSpec {
  domain: string;
  notFound: { code: ErrorCode; message: string };
  conflict: { code: ErrorCode; message: string };
  expectedVersion: number;
}

export async function requireCasRow<TRow>(
  rows: TRow[],
  reload: () => Promise<{ version: number } | null>,
  spec: CasMissSpec,
): Promise<TRow> {
  const first = rows[0];
  if (first) return first;
  const still = await reload();
  if (!still) throw new BizException(spec.notFound.code, spec.notFound.message);
  throwVersionConflict({
    domain: spec.domain,
    code: spec.conflict.code,
    message: spec.conflict.message,
    currentVersion: still.version,
    expectedVersion: spec.expectedVersion,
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
