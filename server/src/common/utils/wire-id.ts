import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';

export function toWireId(id: bigint): number {
  const n = Number(id);
  if (!Number.isSafeInteger(n)) {
    throw new BizException(ERR.SYSTEM.DATA_CONFLICT, `标识 ${id.toString()} 超出安全整数范围`);
  }
  return n;
}

export function toWireIdOrNull(id: bigint | null | undefined): number | null {
  if (id == null) return null;
  return toWireId(id);
}
