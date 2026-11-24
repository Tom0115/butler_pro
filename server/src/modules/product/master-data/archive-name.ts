import type { ErrorCode } from '@butler/api-contracts';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { toWireId } from '../../../common/utils/wire-id.js';

export type ArchiveNameConflictDetails = {
  reason: 'archive_disabled_conflict' | 'archive_name_taken';
  existing: { id: string; name: string; status: string } | null;
};

export type ArchiveNameRow = { id: bigint; name: string; status: string };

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
