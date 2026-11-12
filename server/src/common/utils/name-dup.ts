import { normalizeForDup } from '@butler/api-contracts';

export { normalizeForDup };

export const nameNormOf = (s: string): string => normalizeForDup(s);
