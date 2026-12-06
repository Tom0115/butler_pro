import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';

const WIRE_ID = /^[1-9]\d{0,18}$/;
const DB_ID_MAX = 9223372036854775807n;

export function toDbId(wire: string | bigint): bigint {
  if (typeof wire === 'bigint') return wire;
  if (!WIRE_ID.test(wire)) {
    throw new BizException(ERR.VALIDATION.FAILED, 'ID 格式不正确');
  }
  const id = BigInt(wire);
  if (id > DB_ID_MAX) {
    throw new BizException(ERR.VALIDATION.FAILED, 'ID 超出范围');
  }
  return id;
}

export function toWireId(id: bigint | number): string {
  return id.toString();
}

export function toDbIds(ids: string[]): bigint[] {
  return [...new Set(ids)].map((id) => toDbId(id)).sort(compareDbId);
}

export function compareDbId(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function toWireIdOrNull(id: bigint | number | null | undefined): string | null {
  return id == null ? null : id.toString();
}
