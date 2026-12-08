import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, PRODUCT_STATUS, SALE_DOC_STATUS, SALE_ITEM_KIND } from '@butler/api-contracts';
import { Prisma } from '../../generated/prisma-client/client.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { PRISMA_CODES } from '../../common/prisma/prisma-codes.js';
import { translateDbError } from '../../common/prisma/translate-db-error.js';
import {
  assertNoDuplicateProducts,
  assertProductsPresent,
  assertProductsSellable,
  assertSaleDocActive,
  diffAddedProductIds,
  findMissingProductIds,
  isCompletedSaleDoc,
  PRODUCT_DELETED_ON_WRITE,
  SALE_ITEM_PRODUCT_DUPLICATED,
  SALE_ORDER_CAS,
  SALE_ORDER_NOT_FOUND,
  SALE_ORDER_VERSION_CONFLICT,
  SALE_RETURN_CAS,
  SALE_RETURN_NOT_FOUND,
  SALE_RETURN_VERSION_CONFLICT,
  saleOrderWriteGuard,
  saleReturnWriteGuard,
  type SaleProductGuardView,
} from './sale-guard.js';

function makePrismaError(code: string, meta: Record<string, unknown>) {
  return new Prisma.PrismaClientKnownRequestError(`prisma ${code}`, {
    code,
    clientVersion: 'test',
    meta,
  });
}

test('双实体 CAS 域常量保持对称完整', () => {
  assert.deepEqual(SALE_ORDER_CAS, {
    domain: 'salesOrder',
    notFound: SALE_ORDER_NOT_FOUND,
    conflict: SALE_ORDER_VERSION_CONFLICT,
  });
  assert.deepEqual(SALE_RETURN_CAS, {
    domain: 'saleReturnOrder',
    notFound: SALE_RETURN_NOT_FOUND,
    conflict: SALE_RETURN_VERSION_CONFLICT,
  });
});

describe('单据状态守卫（isCompletedSaleDoc / assertSaleDocActive）', () => {
  it('仅 completed 视为有效可变更态', () => {
    assert.equal(isCompletedSaleDoc(SALE_DOC_STATUS.COMPLETED), true);
    assert.equal(isCompletedSaleDoc(SALE_DOC_STATUS.CANCELLED), false);
    assert.equal(isCompletedSaleDoc('pending'), false);
  });

  it('assertSaleDocActive：completed 放行，非 completed 按传入错误抛出', () => {
    const err = { code: ERR.SALE.ORDER_NOT_EDITABLE, message: '仅已出库的销售单可编辑' };
    assert.doesNotThrow(() => assertSaleDocActive(SALE_DOC_STATUS.COMPLETED, err));
    assert.throws(
      () => assertSaleDocActive(SALE_DOC_STATUS.CANCELLED, err),
      (e: unknown) =>
        e instanceof BizException &&
        e.bizCode === ERR.SALE.ORDER_NOT_EDITABLE &&
        e.bizMessage === '仅已出库的销售单可编辑',
    );
  });
});

describe('分实体 DB 异常映射（saleOrderWriteGuard / saleReturnWriteGuard）', () => {
  it('saleOrderWriteGuard：精确区分商品/客户/用户/销售单主表外键与未知外键，绝不串台退货单话术或谎报商品删除', () => {
    const guard = saleOrderWriteGuard('salesUpdate');
    assert.equal(guard.notFound, undefined);

    const checkFk = (fieldName: string, expectedCode: string, expectedMsgPart: string) => {
      const translated = translateDbError(
        makePrismaError(PRISMA_CODES.FK, { field_name: fieldName }),
        guard,
        guard.context,
      );
      assert.ok(translated instanceof BizException, `field=${fieldName}`);
      assert.equal(translated.bizCode, expectedCode, `field=${fieldName}`);
      assert.match(translated.bizMessage, new RegExp(expectedMsgPart), `field=${fieldName}`);
    };

    checkFk('sales_order_items_product_id_fkey', ERR.PRODUCT.NOT_FOUND, PRODUCT_DELETED_ON_WRITE.message);
    checkFk('inventories_product_id_fkey', ERR.PRODUCT.NOT_FOUND, PRODUCT_DELETED_ON_WRITE.message);
    checkFk('productId', ERR.PRODUCT.NOT_FOUND, PRODUCT_DELETED_ON_WRITE.message);
    checkFk('sales_orders_customer_id_fkey', ERR.CUSTOMER.NOT_FOUND, '客户不存在');
    checkFk('sales_orders_creator_id_fkey', ERR.SYSTEM.USER_NOT_FOUND, '操作账号不存在');
    checkFk('inventory_records_operator_id_fkey', ERR.SYSTEM.USER_NOT_FOUND, '操作账号不存在');
    checkFk('operation_logs_user_id_fkey', ERR.SYSTEM.USER_NOT_FOUND, '操作账号不存在');
    checkFk('sales_order_items_sales_order_id_fkey', ERR.SALE.ORDER_NOT_FOUND, SALE_ORDER_NOT_FOUND.message);
    checkFk('sales_orders_cancelled_by_fkey', ERR.SYSTEM.DATA_CONFLICT, '关联数据不存在');
    checkFk('unknown_constraint_fkey', ERR.SYSTEM.DATA_CONFLICT, '关联数据不存在');

    const orderSelfFk = translateDbError(
      makePrismaError(PRISMA_CODES.FK, { field_name: 'sales_order_items_sales_order_id_fkey' }),
      guard,
      guard.context,
    ) as BizException;
    assert.doesNotMatch(orderSelfFk.bizMessage, /原单仅为可选带数/);

    const p2025 = makePrismaError(PRISMA_CODES.NOT_FOUND, {});
    assert.equal(translateDbError(p2025, guard, guard.context), p2025);
  });

  it('saleOrderWriteGuard：明细唯一键翻 ITEM_PRODUCT_DUPLICATED、单号唯一键翻 DATA_CONFLICT、不串退货索引', () => {
    const guard = saleOrderWriteGuard('salesCreate');

    const dupItem = translateDbError(
      makePrismaError(PRISMA_CODES.UNIQUE, { target: 'sales_order_items_order_product_key' }),
      guard,
      guard.context,
    );
    assert.ok(dupItem instanceof BizException);
    assert.equal(dupItem.bizCode, SALE_ITEM_PRODUCT_DUPLICATED.code);
    assert.equal(dupItem.bizMessage, SALE_ITEM_PRODUCT_DUPLICATED.message);

    const dupItemCols = translateDbError(
      makePrismaError(PRISMA_CODES.UNIQUE, { target: ['sales_order_id', 'product_id'] }),
      guard,
      guard.context,
    );
    assert.ok(dupItemCols instanceof BizException);
    assert.equal(dupItemCols.bizCode, SALE_ITEM_PRODUCT_DUPLICATED.code);

    const dupNo = translateDbError(
      makePrismaError(PRISMA_CODES.UNIQUE, { target: 'sales_orders_order_no_key' }),
      guard,
      guard.context,
    );
    assert.ok(dupNo instanceof BizException);
    assert.equal(dupNo.bizCode, ERR.SYSTEM.DATA_CONFLICT);

    const foreignUnique = makePrismaError(PRISMA_CODES.UNIQUE, {
      target: 'sale_return_items_return_product_key',
    });
    assert.equal(translateDbError(foreignUnique, guard, guard.context), foreignUnique);
  });

  it('saleReturnWriteGuard：精确区分原销售单外键、退货单主表外键、未知外键与唯一键', () => {
    const guard = saleReturnWriteGuard('saleReturnUpdate');
    assert.equal(guard.notFound, undefined);

    const checkFk = (fieldName: string, expectedCode: string, expectedMsgPart: string) => {
      const translated = translateDbError(
        makePrismaError(PRISMA_CODES.FK, { field_name: fieldName }),
        guard,
        guard.context,
      );
      assert.ok(translated instanceof BizException, `field=${fieldName}`);
      assert.equal(translated.bizCode, expectedCode, `field=${fieldName}`);
      assert.match(translated.bizMessage, new RegExp(expectedMsgPart), `field=${fieldName}`);
    };

    checkFk('sale_return_items_product_id_fkey', ERR.PRODUCT.NOT_FOUND, PRODUCT_DELETED_ON_WRITE.message);
    checkFk('sale_return_orders_customer_id_fkey', ERR.CUSTOMER.NOT_FOUND, '客户不存在');
    checkFk('sale_return_orders_operator_id_fkey', ERR.SYSTEM.USER_NOT_FOUND, '操作账号不存在');
    checkFk('sale_return_orders_sales_order_id_fkey', ERR.SALE.ORDER_NOT_FOUND, '原销售单不存在');
    checkFk('sale_return_items_return_order_id_fkey', ERR.SALE.RETURN_NOT_FOUND, SALE_RETURN_NOT_FOUND.message);
    checkFk('sale_return_orders_cancelled_by_fkey', ERR.SYSTEM.DATA_CONFLICT, '关联数据不存在');

    const dupItem = translateDbError(
      makePrismaError(PRISMA_CODES.UNIQUE, { target: 'sale_return_items_return_product_key' }),
      guard,
      guard.context,
    );
    assert.ok(dupItem instanceof BizException);
    assert.equal(dupItem.bizCode, SALE_ITEM_PRODUCT_DUPLICATED.code);

    const dupNo = translateDbError(
      makePrismaError(PRISMA_CODES.UNIQUE, { target: 'sale_return_orders_return_no_key' }),
      guard,
      guard.context,
    );
    assert.ok(dupNo instanceof BizException);
    assert.equal(dupNo.bizCode, ERR.SYSTEM.DATA_CONFLICT);

    const p2025 = makePrismaError(PRISMA_CODES.NOT_FOUND, {});
    assert.equal(translateDbError(p2025, guard, guard.context), p2025);
  });

  it('兼容 @prisma/adapter-pg 的 driverAdapterError.cause.constraint.index 形态', () => {
    const adapterFk = makePrismaError(PRISMA_CODES.FK, {
      driverAdapterError: {
        cause: { constraint: { index: 'sale_return_items_return_order_id_fkey' } },
      },
    });
    const translatedFk = translateDbError(adapterFk, saleReturnWriteGuard('saleReturnUpdate'), 'saleReturnUpdate');
    assert.ok(translatedFk instanceof BizException);
    assert.equal(translatedFk.bizCode, SALE_RETURN_NOT_FOUND.code);
    assert.equal(translatedFk.bizMessage, SALE_RETURN_NOT_FOUND.message);

    const adapterUnique = makePrismaError(PRISMA_CODES.UNIQUE, {
      driverAdapterError: {
        cause: { constraint: { index: 'sales_order_items_order_product_key' } },
      },
    });
    const translatedUnique = translateDbError(
      adapterUnique,
      saleOrderWriteGuard('salesCreate'),
      'salesCreate',
    );
    assert.ok(translatedUnique instanceof BizException);
    assert.equal(translatedUnique.bizCode, SALE_ITEM_PRODUCT_DUPLICATED.code);
  });
});

describe('diffAddedProductIds（C9 新增商品差集纯函数）', () => {
  it('全部为原单既有商品时返回空数组', () => {
    assert.deepEqual(
      diffAddedProductIds([{ productId: 1n }, { productId: 2n }], [2n, 1n]),
      [],
    );
  });

  it('过滤既有商品与忽略老单自定义行，仅返回去重保序的新增商品', () => {
    assert.deepEqual(
      diffAddedProductIds(
        [{ productId: null }, { productId: 3n }],
        [9n, 3n, 5n, 9n],
      ),
      [9n, 5n],
    );
  });

  it('原单全自定义行或新单为空数组时行为稳定', () => {
    assert.deepEqual(diffAddedProductIds([{ productId: null }], [4n, 1n]), [4n, 1n]);
    assert.deepEqual(diffAddedProductIds([{ productId: 1n }], []), []);
  });
});

describe('findMissingProductIds / assertProductsPresent（纯 bigint 商品存在性）', () => {
  it('支持 Set 与 Map，全部存在返回空数组且不抛', () => {
    assert.deepEqual(findMissingProductIds([1n, 2n], new Set([1n, 2n])), []);
    assert.doesNotThrow(() =>
      assertProductsPresent([1n, 2n], new Map([[1n, true], [2n, true]])),
    );
  });

  it('多个缺失：去重后按 bigint 数值升序（100 排在 10 后、10 排在 2 后）', () => {
    assert.deepEqual(
      findMissingProductIds([100n, 2n, 10n, 2n, 5n], new Set([5n])),
      [2n, 10n, 100n],
    );
  });

  it('缺失时抛 PRODUCT_NOT_FOUND，details 带全量 missingProductIds，message 只列前 5 个', () => {
    assert.throws(
      () => assertProductsPresent([10n, 2n, 3n, 4n, 5n, 6n, 7n], new Set([10n])),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizCode, ERR.PRODUCT.NOT_FOUND);
        assert.notEqual(err.bizCode, ERR.VALIDATION.FAILED);
        assert.equal(err.bizMessage, '商品 2、3、4、5、6 不存在');
        assert.deepEqual(err.bizDetails, { missingProductIds: ['2', '3', '4', '5', '6', '7'] });
        return true;
      },
    );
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

  it('message 截断前 5 个重复名且 details 保留全量', () => {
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
        assert.equal((err.bizDetails as unknown[]).length, 7);
        return true;
      },
    );
  });

  it('byId 缺快照时优雅退化为裸 id', () => {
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

describe('assertProductsSellable（零 IO 纯函数停售断言）', () => {
  const product = (
    id: bigint,
    over: Partial<SaleProductGuardView> = {},
  ): [bigint, SaleProductGuardView] => [
    id,
    {
      id,
      name: `商品${id}`,
      code: `C${id}`,
      spec: null,
      brandName: null,
      status: PRODUCT_STATUS.ENABLED,
      ...over,
    },
  ];

  it('目标为空、全部启用或快照不含该 id 时均不抛', () => {
    const byId = new Map([
      product(1n),
      product(2n, { status: PRODUCT_STATUS.DISABLED }),
    ]);
    assert.doesNotThrow(() => assertProductsSellable([], byId));
    assert.doesNotThrow(() => assertProductsSellable([1n], byId));
    assert.doesNotThrow(() => assertProductsSellable([99n], byId));
  });

  it('乱序且含重复 id 的停售商品：按 bigint 升序确定性点名与输出 details', () => {
    const byId = new Map([
      product(10n, { status: PRODUCT_STATUS.DISABLED }),
      product(2n, { status: PRODUCT_STATUS.DISABLED }),
      product(7n, { status: PRODUCT_STATUS.DISABLED }),
      product(3n, { status: PRODUCT_STATUS.ENABLED }),
    ]);
    assert.throws(
      () => assertProductsSellable([10n, 3n, 7n, 2n, 10n], byId),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(err.bizCode, ERR.PRODUCT.DISABLED);
        assert.equal(
          err.bizMessage,
          '商品 C2 商品2、C7 商品7、C10 商品10 已停售，请启用后再开单或移除对应行',
        );
        assert.deepEqual(err.bizDetails, { disabledProductIds: ['2', '7', '10'] });
        return true;
      },
    );
  });

  it('同名不同款停售：点名带编码规格品牌可分辨', () => {
    const byId = new Map([
      product(1n, {
        name: '可乐',
        code: 'P1001',
        spec: '500ml',
        brandName: '可口可乐',
        status: PRODUCT_STATUS.DISABLED,
      }),
      product(2n, {
        name: '可乐',
        code: 'P1002',
        spec: '330ml',
        brandName: '百事',
        status: PRODUCT_STATUS.DISABLED,
      }),
    ]);
    assert.throws(
      () => assertProductsSellable([2n, 1n], byId),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(
          err.bizMessage,
          '商品 P1001 可乐 500ml（可口可乐）、P1002 可乐 330ml（百事） 已停售，请启用后再开单或移除对应行',
        );
        assert.deepEqual(err.bizDetails, { disabledProductIds: ['1', '2'] });
        return true;
      },
    );
  });

  it('超过 5 个停售商品：message 稳定截断前 5 个，details 保留全量升序', () => {
    const ids = [7n, 6n, 5n, 4n, 3n, 2n, 1n];
    const byId = new Map(ids.map((id) => product(id, { status: PRODUCT_STATUS.DISABLED })));
    assert.throws(
      () => assertProductsSellable(ids, byId),
      (err: unknown) => {
        assert.ok(err instanceof BizException);
        assert.equal(
          err.bizMessage,
          '商品 C1 商品1、C2 商品2、C3 商品3、C4 商品4、C5 商品5 已停售，请启用后再开单或移除对应行',
        );
        assert.deepEqual(err.bizDetails, { disabledProductIds: ['1', '2', '3', '4', '5', '6', '7'] });
        return true;
      },
    );
  });
});
