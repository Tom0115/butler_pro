import { ERR } from '@butler/api-contracts';
import type { CasDomain } from '../../../common/crud/cas.js';
import type { TxErrorMap } from '../../../common/prisma/translate-db-error.js';
import {
  BRAND_NOT_FOUND_ON_WRITE,
  CATEGORY_NOT_FOUND_ON_WRITE,
  UNIT_NOT_FOUND_ON_WRITE,
} from '../dictionaries/reference-lock.js';

export const PRODUCT_NOT_FOUND = { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' };
export const PRODUCT_VERSION_CONFLICT = {
  code: ERR.PRODUCT.VERSION_CONFLICT,
  message: '该商品已被他人修改，请刷新后重试',
};

export const PRODUCT_CAS: CasDomain = {
  domain: 'product',
  notFound: PRODUCT_NOT_FOUND,
  conflict: PRODUCT_VERSION_CONFLICT,
};

export function productUniqueGuard(code?: string): Pick<TxErrorMap, 'uniqueByField'> {
  return {
    uniqueByField: (target) => {
      if (target.includes('dup_key')) {
        return {
          code: ERR.PRODUCT.NAME_DUPLICATED,
          message: '商品已存在（名称+规格+品牌相同）；若属已停用的商品，请在商品管理中取消「隐藏停用商品」后启用',
          details: { uniqueField: 'dup_key' },
        };
      }
      if (target.includes('code')) {
        return {
          code: ERR.PRODUCT.CODE_EXISTS,
          message: code !== undefined ? `商品编码"${code}"已存在` : '商品编码已存在',
          details: { uniqueField: 'code' },
        };
      }

      return {
        code: ERR.PRODUCT.CODE_EXISTS,
        message: '商品编码或「名称+规格+品牌」与已有商品冲突，请核对后再提交',
      };
    },
  };
}

export const PRODUCT_DELETE_GUARD = {
  fk: {
    code: ERR.PRODUCT.IN_USE,
    message: '删除瞬间有新的库存或单据挂上了商品，本次未删除，请刷新后重试；长期不用可改为停用',
  },
} satisfies Pick<TxErrorMap, 'fk'>;

export const PRODUCT_CATEGORY_FK_GUARD = {
  fk: {
    code: ERR.DICTIONARY.CATEGORY_NOT_FOUND,
    message: '目标分类不存在或已被删除，请刷新后重试',
  },
} satisfies Pick<TxErrorMap, 'fk'>;

export const PRODUCT_FK_GUARD = {
  fkByField: (field: string) => {
    if (field.includes('category')) {
      return CATEGORY_NOT_FOUND_ON_WRITE;
    }
    if (field.includes('brand')) {
      return BRAND_NOT_FOUND_ON_WRITE;
    }
    if (field.includes('unit')) {
      return UNIT_NOT_FOUND_ON_WRITE;
    }
    return undefined;
  },
  fk: {
    code: ERR.DICTIONARY.UNIT_NOT_FOUND,
    message: '所选单位/分类/品牌不存在或已被删除，请刷新后重试',
  },
} satisfies Pick<TxErrorMap, 'fk' | 'fkByField'>;
