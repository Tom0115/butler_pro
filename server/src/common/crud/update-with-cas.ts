import { assertCasVersion, requireCasRow, type CasDomain } from './cas.js';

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
