import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';

const WIRE_ID = /^[1-9]\d{0,18}$/;
const DB_ID_MAX = 9223372036854775807n;

export function toDbId(wire: string): bigint {
  if (!WIRE_ID.test(wire)) {
    throw new BizException(ERR.VALIDATION.FAILED, 'ID 格式不正确');
  }
  const id = BigInt(wire);
  if (id > DB_ID_MAX) {
    throw new BizException(ERR.VALIDATION.FAILED, 'ID 超出范围');
  }
  return id;
}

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
