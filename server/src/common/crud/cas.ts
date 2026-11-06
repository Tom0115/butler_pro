import type { ErrorCode } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { metrics } from '../metrics/metrics.js';

// 九段第 6 段的后半：CAS（updateManyAndReturn / deleteMany where id+version）返回空数组时，
// 必须再回查一次区分「行没了（NOT_FOUND）」与「版本过期（VERSION_CONFLICT）」，
// 并且统一两件事：计数 version_conflict_total{domain}、details 带 { currentVersion, expectedVersion }
// （crud.md §6：只给一句中文，前端就只能让人自己去猜要不要刷新）。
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

// 版本冲突的唯一出口：计数 + details 形状只在这里定义一次。
// update 的空数组回查（requireCasRow）与 delete 写前的版本预检（锁内/事务内读到 before.version）都走它，
// 免得两处各写一遍 metrics + details、将来形状漂移。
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
