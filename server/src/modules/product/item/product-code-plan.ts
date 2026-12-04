import {
  AUTO_CODE_RESERVED_MESSAGE,
  ERR,
  codeIssue,
  isReservedAutoCode,
  normalizeCodeInput,
} from '@butler/api-contracts';
import { BizException } from '../../../common/exceptions/biz.exception.js';

export type ProductCodeAction = 'create' | 'update' | 'import';

export type ProductCodePlan =
  | { kind: 'auto' }
  | { kind: 'keep'; code: string }
  | { kind: 'manual'; code: string };

export function resolveProductCode(input: {
  raw: string | undefined;
  action: ProductCodeAction;
  beforeCode?: string;
}): ProductCodePlan {
  const code = normalizeCodeInput(input.raw ?? '');
  if (code === '' && input.action !== 'update') {
    return { kind: 'auto' };
  }
  if (input.action === 'update') {
    if (input.raw === undefined) {
      return { kind: 'keep', code: input.beforeCode ?? '' };
    }
    if (code === input.beforeCode) {
      return { kind: 'keep', code };
    }
  }
  const issue = codeIssue(code);
  if (issue) {
    throw new BizException(ERR.PRODUCT.CODE_INVALID, `编码"${code}"${issue}`);
  }
  if (isReservedAutoCode(code)) {
    throw new BizException(ERR.PRODUCT.CODE_INVALID, `编码"${code}"${AUTO_CODE_RESERVED_MESSAGE}`);
  }
  return { kind: 'manual', code };
}
