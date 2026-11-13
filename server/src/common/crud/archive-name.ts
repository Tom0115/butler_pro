import type { ErrorCode } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { toWireId } from '../utils/wire-id.js';

export type ArchiveNameConflictDetails = {
  reason: 'archive_disabled_conflict' | 'archive_name_taken';
  existing: { id: number; name: string; status: string } | null;
};

export function disabledNameConflictMessage(label: string, name: string): string {
  return `${label}「${name}」已存在但处于停用状态：在${label}管理中取消勾选「隐藏停用${label}」即可看到并启用它（启用后就是这条档案），或换一个名称`;
}

export type ArchiveNameRow = { id: bigint; name: string; status: string };

export async function refineArchiveNameConflict<TRow extends ArchiveNameRow>(spec: {
  err: unknown;
  existsCode: ErrorCode;
  label: string;
  findByName: () => Promise<TRow | null>;
  isDisabled: (row: TRow) => boolean;
}): Promise<never> {
  if (spec.err instanceof BizException && spec.err.bizCode === spec.existsCode) {
    const dup = await spec.findByName();
    const disabledDup = dup !== null && spec.isDisabled(dup) ? dup : null;
    const details: ArchiveNameConflictDetails = {
      reason: disabledDup !== null ? 'archive_disabled_conflict' : 'archive_name_taken',
      existing: dup !== null ? { id: toWireId(dup.id), name: dup.name, status: dup.status } : null,
    };
    throw new BizException(
      spec.existsCode,
      disabledDup !== null
        ? disabledNameConflictMessage(spec.label, disabledDup.name)
        : `${spec.label}名称已存在`,
      details,
    );
  }
  throw spec.err;
}

export function assertArchiveEnabled(
  row: ArchiveNameRow,
  opts: { disabledStatus: string; code: ErrorCode; label: string },
): void {
  if (row.status === opts.disabledStatus) {
    const details: ArchiveNameConflictDetails = {
      reason: 'archive_disabled_conflict',
      existing: { id: toWireId(row.id), name: row.name, status: row.status },
    };
    throw new BizException(
      opts.code,
      `${opts.label}「${row.name}」已停用，请先在${opts.label}管理中启用后再使用`,
      details,
    );
  }
}
