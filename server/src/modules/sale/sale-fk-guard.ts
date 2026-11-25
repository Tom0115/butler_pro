import { ERR, type ErrorCode } from '@butler/api-contracts';
import { CUSTOMER_NOT_FOUND_ON_WRITE } from '../customer/lock-customer.js';
import { PRODUCT_DELETED_ON_WRITE } from './product-assert.js';

export const ORDER_EDIT_CONFLICT = { code: ERR.ORDER.NOT_EDITABLE, message: '单据已被他人修改，请刷新后重试' };
export const ORDER_CANCEL_CONFLICT = { code: ERR.ORDER.NOT_CANCELLABLE, message: '单据已被他人修改，请刷新后重试' };

export function saleFkGuard(context: string, notFound?: { code: ErrorCode; message: string }) {
  return {
    fkByField: (field: string) => {
      if (field.includes('product')) return PRODUCT_DELETED_ON_WRITE;
      if (field.includes('customer')) {
        return CUSTOMER_NOT_FOUND_ON_WRITE;
      }
      if (field.includes('creator') || field.includes('operator') || field.includes('user')) {
        return { code: ERR.SYSTEM.USER_NOT_FOUND, message: '操作账号不存在，请重新登录' };
      }
      if (field.includes('sales_order')) {
        return {
          code: ERR.ORDER.NOT_EDITABLE,
          message: '原销售单不存在或已被删除；原单仅为可选带数，可直接不关联原单重新提交',
        };
      }
      return undefined;
    },
    fk: PRODUCT_DELETED_ON_WRITE,
    context,
    notFound,
  };
}
