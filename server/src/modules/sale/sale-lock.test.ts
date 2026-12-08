import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CUSTOMER_STATUS, ERR } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { lockSaleCustomerIfNeeded, lockSaleProducts } from './sale-lock.js';

describe('lockSaleCustomerIfNeeded（仅新客户 FOR SHARE 锁行并校验启用）', () => {
  type CustomerTx = Parameters<typeof lockSaleCustomerIfNeeded>[0];

  const noQuery = {
    $queryRaw: async () => {
      throw new Error('customerId 为 null 不得查客户表');
    },
  } as unknown as CustomerTx;

  function txReturning(rows: Array<{ id: bigint; status: string }>): CustomerTx {
    return { $queryRaw: async () => rows } as unknown as CustomerTx;
  }

  it('null：零查询直接放行', async () => {
    await lockSaleCustomerIfNeeded(noQuery, null);
  });

  it('启用客户：放行', async () => {
    await lockSaleCustomerIfNeeded(txReturning([{ id: 9n, status: CUSTOMER_STATUS.ENABLED }]), 9n);
  });

  it('停用客户：拒 CUSTOMER.DISABLED', async () => {
    await assert.rejects(
      () => lockSaleCustomerIfNeeded(txReturning([{ id: 5n, status: CUSTOMER_STATUS.DISABLED }]), 5n),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.CUSTOMER.DISABLED,
    );
  });

  it('不存在客户：拒 CUSTOMER.NOT_FOUND', async () => {
    await assert.rejects(
      () => lockSaleCustomerIfNeeded(txReturning([]), 99n),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.CUSTOMER.NOT_FOUND,
    );
  });
});

describe('lockSaleProducts（合并多组去重升序锁商品）', () => {
  it('合并 bigint 数组与带可空 productId 的行对象，跳过 null；空集零查询', async () => {
    let calls = 0;
    const lockedValues: bigint[] = [];
    const tx = {
      $queryRaw: async (_strings: TemplateStringsArray, ...values: unknown[]) => {
        calls += 1;
        const sqlArg = values[0] as { values?: bigint[] };
        if (Array.isArray(sqlArg?.values)) lockedValues.push(...sqlArg.values);
        return [];
      },
    } as unknown as Parameters<typeof lockSaleProducts>[0];

    await lockSaleProducts(tx, [{ productId: null }], []);
    assert.equal(calls, 0);

    await lockSaleProducts(tx, [{ productId: 9n }, { productId: null }], [3n, 9n, 5n]);
    assert.equal(calls, 1);
    assert.deepEqual(lockedValues, [3n, 5n, 9n]);
  });
});
