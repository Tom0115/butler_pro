import {
  DB_ID_MAX,
  ERR,
  ID_RANGE_MESSAGE,
  ID_SHAPE_MESSAGE,
  isWireIdShape,
} from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';

export function toDbId(id: string | bigint): bigint {
  if (typeof id === 'bigint') return id;
  if (!isWireIdShape(id)) {
    throw new BizException(ERR.VALIDATION.FAILED, ID_SHAPE_MESSAGE);
  }
  const value = BigInt(id);
  if (value > DB_ID_MAX) {
    throw new BizException(ERR.VALIDATION.FAILED, ID_RANGE_MESSAGE);
  }
  return value;
}

export function toWireId(id: bigint | number): string {
  if (typeof id === 'number' && (!Number.isSafeInteger(id) || id < 1)) {
    throw new BizException(ERR.VALIDATION.FAILED, ID_SHAPE_MESSAGE);
  }
  return id.toString();
}

export function toDbIds(ids: string[]): bigint[] {
  return canonicalDbIds(ids.map((id) => toDbId(id)));
}

export function toWireIdOrNull(id: bigint | number | null | undefined): string | null {
  return id == null ? null : toWireId(id);
}

export function canonicalDbIds(ids: Iterable<bigint>): bigint[] {
  return [...new Set(ids)].sort(compareDbId);
}

export function compareDbId(a: bigint, b: bigint): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
