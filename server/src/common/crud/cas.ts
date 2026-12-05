import { ERR, type ErrorCode } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger/logger.js';

export interface CasDomain {
  domain: string;
  notFound: { code: ErrorCode; message: string };
  conflict: { code: ErrorCode; message: string };
}

export type CasPatch<TMutation extends object> = Omit<TMutation, 'version'>;

export interface CasPatchPlan<TPatch extends object> {
  patch: TPatch;
  changedFields: readonly string[];
}

function casMiss(
  currentRow: { version: number } | null,
  domain: CasDomain,
  expectedVersion: number,
  anomalyMessage = '写入未生效，请稍后重试',
): never {
  if (!currentRow) throw new BizException(domain.notFound.code, domain.notFound.message);
  if (currentRow.version !== expectedVersion) {
    throw new BizException(domain.conflict.code, domain.conflict.message, {
      currentVersion: currentRow.version,
      expectedVersion,
    });
  }
  logger.warn(
    `cas 异常分支：版本未变但写入 0 行（domain=${domain.domain} expectedVersion=${expectedVersion}）`,
  );
  throw new BizException(ERR.SYSTEM.DATA_CONFLICT, anomalyMessage, {
    domain: domain.domain,
    currentVersion: currentRow.version,
    expectedVersion,
  });
}

export function casExpect<T extends { version: number }>(
  row: T | null,
  domain: CasDomain,
  expectedVersion: number,
): asserts row is T {
  if (row && row.version === expectedVersion) return;
  casMiss(row, domain, expectedVersion);
}

export async function casWrite<TRow>(args: {
  domain: CasDomain;
  expectedVersion: number;
  execute: () => Promise<TRow[]>;
  reloadVersion: () => Promise<{ version: number } | null>;
}): Promise<TRow> {
  const rows = await args.execute();
  if (rows.length > 0) return rows[0];
  casMiss(await args.reloadVersion(), args.domain, args.expectedVersion);
}

export async function casDelete(args: {
  count: number;
  domain: CasDomain;
  expectedVersion: number;
  reloadVersion: () => Promise<{ version: number } | null>;
}): Promise<void> {
  if (args.count > 0) return;
  casMiss(await args.reloadVersion(), args.domain, args.expectedVersion, '删除未生效，请稍后重试');
}

export interface CasUpdateArgs<TBefore extends { version: number }, TPatch extends object, TRow> {
  domain: CasDomain;
  id: bigint;
  expectedVersion: number;
  load: () => Promise<TBefore | null>;
  plan: (before: TBefore) => CasPatchPlan<TPatch>;
  write: (
    where: { id: bigint; version: number },
    data: TPatch & { version: { increment: number } },
  ) => Promise<TRow[]>;
}

export type CasUpdateOutcome<TBefore extends { version: number }, TRow> =
  | { changed: false; before: TBefore; changedFields: readonly string[] }
  | { changed: true; before: TBefore; row: TRow; changedFields: readonly string[] };

export async function casUpdate<TBefore extends { version: number }, TPatch extends object, TRow>(
  args: CasUpdateArgs<TBefore, TPatch, TRow>,
): Promise<CasUpdateOutcome<TBefore, TRow>> {
  const before = await args.load();
  casExpect(before, args.domain, args.expectedVersion);
  const { patch, changedFields } = args.plan(before);
  if ('version' in patch) throw new Error('plan 禁止返回 version 键');
  if (Object.keys(patch).length === 0) {
    return { changed: false, before, changedFields };
  }
  const row = await casWrite({
    domain: args.domain,
    expectedVersion: args.expectedVersion,
    execute: () =>
      args.write(
        { id: args.id, version: args.expectedVersion },
        { ...patch, version: { increment: 1 } },
      ),
    reloadVersion: args.load,
  });
  return { changed: true, before, row, changedFields };
}
