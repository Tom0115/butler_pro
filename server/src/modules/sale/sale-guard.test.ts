import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { CUSTOMER_STATUS, ERR, SALE_ITEM_KIND, type SaleItemInput, type StandardSaleItemInput } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import {
  assertNoDuplicateProducts,
  assertProductsPresent,
  assertSaleCustomerUsable,
  assertSaleProductsEnabled,
  isCompletedSalesOrder,
  missingProductIds,
  standardProductDbIds,
} from './sale-guard.js';

test('isCompletedSalesOrder：仅 completed 可编辑/开票', () => {
  assert.equal(isCompletedSalesOrder('completed'), true);
  assert.equal(isCompletedSalesOrder('cancelled'), false);
  assert.equal(isCompletedSalesOrder('pending'), false);
});

describe('missingProductIds（商品存在性纯函数）', () => {
  it('全部存在：返回空数组', () => {
    assert.deepEqual(missingProductIds(['1', '2'], [1n, 2n]), []);
  });

  it('单个缺失：返回该 id', () => {
    assert.deepEqual(missingProductIds(['1', '2'], [1n]), ['2']);
  });

  it('多个缺失：去重后升序，忽略 null/undefined', () => {
    assert.deepEqual(missingProductIds(['5', null, '3', '5', undefined, '4'], [5n]), ['3', '4']);
  });
});

describe('assertProductsPresent（统一 PRODUCT_NOT_FOUND）', () => {
  it('缺失时抛 PRODUCT_NOT_FOUND，details 带全量 missingProductIds，不再抛 VALIDATION_FAILED', () => {
    assert.throws(
      () => assertProductsPresent(['1', '2', '3'], [1n]),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizCode, ERR.PRODUCT.NOT_FOUND);
        assert.notEqual(err.bizCode, ERR.VALIDATION.FAILED);
        assert.deepEqual(err.bizDetails, { missingProductIds: ['2', '3'] });
        assert.match(err.bizMessage, /商品 2、3 不存在/);
        return true;
      },
    );
  });

  it('message 只列前 5 个，details 保留全量', () => {
    assert.throws(
      () => assertProductsPresent(['1', '2', '3', '4', '5', '6', '7'], [1n]),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizMessage, '商品 2、3、4、5、6 不存在');
        assert.deepEqual(err.bizDetails, { missingProductIds: ['2', '3', '4', '5', '6', '7'] });
        return true;
      },
    );
  });

  it('全部存在时不抛', () => {
    assert.doesNotThrow(() => assertProductsPresent(['1', null], [1n]));
  });
});

describe('assertNoDuplicateProducts（明细判重）', () => {
  it('重复时抛 SALE_ITEM_PRODUCT_DUPLICATED，message 带规格品牌编码且 details 含下标', () => {
    const byId = new Map([
      [7n, { name: '可乐', code: 'C7', spec: '500ml', brandName: '可口可乐' }],
      [3n, { name: '雪碧', code: 'C3', spec: null, brandName: null }],
      [9n, { name: '芬达', code: 'C9', spec: '330ml', brandName: null }],
    ]);
    assert.throws(
      () =>
        assertNoDuplicateProducts(
          [
            { kind: SALE_ITEM_KIND.STANDARD, productId: 7n },
            { kind: SALE_ITEM_KIND.CUSTOM },
            { kind: SALE_ITEM_KIND.STANDARD, productId: 3n },
            { kind: SALE_ITEM_KIND.STANDARD, productId: 7n },
            { kind: SALE_ITEM_KIND.STANDARD, productId: 3n },
            { kind: SALE_ITEM_KIND.STANDARD, productId: 9n },
          ],
          byId,
        ),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizCode, ERR.SALE.ITEM_PRODUCT_DUPLICATED);
        assert.notEqual(err.bizCode, ERR.VALIDATION.FAILED);
        assert.equal(
          err.bizMessage,
          '明细中存在重复商品（C7 可乐 500ml（可口可乐）、C3 雪碧），请合并同商品行',
        );
        assert.deepEqual(err.bizDetails, [
          { productId: '7', name: '可乐', spec: '500ml', indices: [0, 3] },
          { productId: '3', name: '雪碧', spec: null, indices: [2, 4] },
        ]);
        return true;
      },
    );
  });

  it('message 截断前 5 个重复名', () => {
    const ids = [1n, 2n, 3n, 4n, 5n, 6n, 7n];
    const byId = new Map(ids.map((id) => [id, { name: `商品${id}`, spec: null }]));
    assert.throws(
      () =>
        assertNoDuplicateProducts(
          ids.flatMap((id) => [
            { kind: SALE_ITEM_KIND.STANDARD, productId: id },
            { kind: SALE_ITEM_KIND.STANDARD, productId: id },
          ]),
          byId,
        ),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizMessage, '明细中存在重复商品（商品1、商品2、商品3、商品4、商品5），请合并同商品行');
        return true;
      },
    );
  });

  it('byId 缺快照时优雅退化：名字与文案退化为裸 id（兜底分支钉死）', () => {
    assert.throws(
      () =>
        assertNoDuplicateProducts(
          [
            { kind: SALE_ITEM_KIND.STANDARD, productId: 9n },
            { kind: SALE_ITEM_KIND.STANDARD, productId: 9n },
          ],
          new Map(),
        ),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizCode, ERR.SALE.ITEM_PRODUCT_DUPLICATED);
        assert.equal(err.bizMessage, '明细中存在重复商品（9），请合并同商品行');
        assert.deepEqual(err.bizDetails, [{ productId: '9', name: '9', spec: null, indices: [0, 1] }]);
        return true;
      },
    );
  });

  it('无重复或仅自定义行不抛', () => {
    const byId = new Map([
      [1n, { name: 'a', spec: null }],
      [2n, { name: 'b', spec: null }],
    ]);
    assert.doesNotThrow(() =>
      assertNoDuplicateProducts(
        [
          { kind: SALE_ITEM_KIND.STANDARD, productId: 1n },
          { kind: SALE_ITEM_KIND.CUSTOM },
          { kind: SALE_ITEM_KIND.CUSTOM },
          { kind: SALE_ITEM_KIND.STANDARD, productId: 2n },
        ],
        byId,
      ),
    );
    assert.doesNotThrow(() => assertNoDuplicateProducts([], byId));
  });
});

describe('standardProductDbIds（标准行商品 id 收集）', () => {
  const item = (over: Partial<StandardSaleItemInput>): SaleItemInput => ({
    kind: SALE_ITEM_KIND.STANDARD,
    productId: '1',
    qty: '1',
    preDiscountUnitPrice: '1',
    finalUnitPrice: '1',
    discountRate: '100',
    taxRate: '0',
    remark: null,
    ...over,
  });
  const custom: SaleItemInput = {
    kind: SALE_ITEM_KIND.CUSTOM,
    name: '运费',
    unit: '次',
    spec: null,
    qty: '1',
    preDiscountUnitPrice: '1',
    finalUnitPrice: '1',
    discountRate: '100',
    taxRate: '0',
    remark: null,
  };

  it('混合行只收标准行，去重且保首现序', () => {
    assert.deepEqual(
      standardProductDbIds([
        item({ productId: '7' }),
        custom,
        item({ productId: '3' }),
        item({ productId: '7' }),
      ]),
      [7n, 3n],
    );
  });

  it('空数组与纯自定义行返回空数组', () => {
    assert.deepEqual(standardProductDbIds([]), []);
    assert.deepEqual(standardProductDbIds([custom]), []);
  });
});

describe('assertSaleProductsEnabled（开单停售校验）', () => {
  const stubDb = (disabledIds: bigint[]) => {
    let queried = false;
    const db = {
      product: {
        findMany: async (args: {
          where: { id: { in: bigint[] }; status: string };
          select: Record<string, unknown>;
        }) => {
          queried = true;
          assert.equal(args.where.status, 'disabled');
          assert.deepEqual(args.select, {
            id: true,
            name: true,
            code: true,
            spec: true,
            brand: { select: { name: true } },
          });
          return disabledIds
            .filter((id) => args.where.id.in.includes(id))
            .map((id) => ({ id, name: `商品${id}`, code: `C${id}`, spec: null, brandName: null }));
        },
      },
    } as unknown as Parameters<typeof assertSaleProductsEnabled>[0];
    return { db, wasQueried: () => queried };
  };

  it('空 ids 在查库前直接放行', async () => {
    const { db, wasQueried } = stubDb([]);
    await assertSaleProductsEnabled(db, []);
    assert.equal(wasQueried(), false);
  });

  it('全部启用不抛', async () => {
    const { db } = stubDb([]);
    await assertSaleProductsEnabled(db, [1n, 2n]);
  });

  it('有停售商品抛 PRODUCT_DISABLED，message 按 名（spec，品牌，code） 点名、details 带全量 wire id', async () => {
    const { db } = stubDb([7n, 3n, 9n]);
    await assert.rejects(
      () => assertSaleProductsEnabled(db, [7n, 3n, 9n]),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizCode, ERR.PRODUCT.DISABLED);
        assert.equal(
          err.bizMessage,
          '商品 C7 商品7、C3 商品3、C9 商品9 已停售，请启用后再开单或移除对应行',
        );
        assert.deepEqual(err.bizDetails, { disabledProductIds: ['7', '3', '9'] });
        return true;
      },
    );
  });

  it('同名不同款停售：文案带规格品牌编码可分辨，不退化为两个裸名', async () => {
    let queried = false;
    const db = {
      product: {
        findMany: async () => {
          queried = true;
          return [
            { id: 1n, name: '可乐', code: 'P1001', spec: '500ml', brand: { name: '可口可乐' } },
            { id: 2n, name: '可乐', code: 'P1002', spec: '330ml', brand: { name: '百事' } },
          ];
        },
      },
    } as unknown as Parameters<typeof assertSaleProductsEnabled>[0];
    await assert.rejects(
      () => assertSaleProductsEnabled(db, [1n, 2n]),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(
          err.bizMessage,
          '商品 P1001 可乐 500ml（可口可乐）、P1002 可乐 330ml（百事） 已停售，请启用后再开单或移除对应行',
        );
        return true;
      },
    );
    assert.ok(queried);
  });
});

describe('assertSaleCustomerUsable（仅新客户锁行并校验启用）', () => {
  type CustomerTx = Parameters<typeof assertSaleCustomerUsable>[0];

  const noQuery = {
    $queryRaw: async () => {
      throw new Error('customerId 为 null 不得查客户表');
    },
  } as unknown as CustomerTx;

  function txReturning(rows: Array<{ id: bigint; status: string }>): CustomerTx {
    return { $queryRaw: async () => rows } as unknown as CustomerTx;
  }

  it('null：零查询直接放行', async () => {
    await assertSaleCustomerUsable(noQuery, null);
  });

  it('启用客户：放行', async () => {
    await assertSaleCustomerUsable(txReturning([{ id: 9n, status: CUSTOMER_STATUS.ENABLED }]), 9n);
  });

  it('停用客户：拒 CUSTOMER.DISABLED', async () => {
    await assert.rejects(
      () => assertSaleCustomerUsable(txReturning([{ id: 5n, status: CUSTOMER_STATUS.DISABLED }]), 5n),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.CUSTOMER.DISABLED,
    );
  });

  it('不存在客户：拒 CUSTOMER.NOT_FOUND', async () => {
    await assert.rejects(
      () => assertSaleCustomerUsable(txReturning([]), 99n),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.CUSTOMER.NOT_FOUND,
    );
  });
});
