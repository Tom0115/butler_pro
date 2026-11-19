import { isMoneyError, type MoneyErrorCategory } from '@butler/money-contract';
import { ERR } from './errors.js';

export interface MoneyErrorMapping {
  code: string;
  category: MoneyErrorCategory;
  message: string;
  context?: Record<string, unknown>;
}

export function mapMoneyError(error: unknown): MoneyErrorMapping | null {
  if (!isMoneyError(error)) return null;
  let code: string;
  if (error.code === 'OUT_OF_RANGE') code = ERR.MONEY.OUT_OF_RANGE;
  else if (error.code === 'INVARIANT_VIOLATION') code = ERR.SYSTEM.ERROR;
  else code = ERR.MONEY.INVALID;
  const out: MoneyErrorMapping = { code, category: error.category, message: error.message };
  if (error.context) out.context = error.context;
  return out;
}
