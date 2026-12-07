import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { CUSTOMER_STATUS, ERR, type SalesUpdateDto } from '@butler/api-contracts';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { parseDate } from '../../common/utils/date.js';
import {
  assertHeadCustomerUsable,
  mergeSaleHead,
  saleHeadChangedFields,
  type SaleOrderHeadRow,
} from './sale-head.js';

function headDoc(over: Partial<SaleOrderHeadRow> = {}): SaleOrderHeadRow {
  return {
    customerId: 5n,
    settlement: 'credit',
    discountAmount: '30.00',
    saleDate: parseDate('2026-12-01'),
    remark: '原备注',
    ...over,
  };
}

function updDto(over: Partial<SalesUpdateDto> = {}): SalesUpdateDto {
  return {
    id: '42',
    customerId: undefined,
    saleDate: '2026-12-01',
    remark: undefined,
    items: [],
    discountAmount: undefined,
    settlement: undefined,
    expectedVersion: 3,
    ...over,
  } as SalesUpdateDto;
}

describe('mergeSaleHead（头部三态差量合并）', () => {
  test('customerId 省略 = keep：客户/结算/优惠/备注全保持原值', () => {
    const head = mergeSaleHead(updDto(), headDoc());
    assert.deepEqual(head.customer, { kind: 'keep' });
    assert.equal(head.customerId, 5n);
    assert.equal(head.settlement, 'credit');
    assert.equal(head.discountAmount, '30.00');
    assert.equal(head.saleDate, '2026-12-01');
    assert.equal(head.remark, '原备注');
  });

  test('customerId null = walkin：散客钳现结（传入 credit 也被钳掉）、remark null 清空', () => {
    const head = mergeSaleHead(updDto({ customerId: null, settlement: 'credit', remark: null }), headDoc());
    assert.deepEqual(head.customer, { kind: 'walkin' });
    assert.equal(head.customerId, null);
    assert.equal(head.settlement, 'cash');
    assert.equal(head.remark, null);
  });

  test('customerId = 原客户（wire 字符串与 bigint 同值）= retained', () => {
    const head = mergeSaleHead(updDto({ customerId: '5' }), headDoc());
    assert.deepEqual(head.customer, { kind: 'retained', customerId: '5' });
    assert.equal(head.customerId, 5n);
  });

  test('customerId 换新客户 = switch', () => {
    const head = mergeSaleHead(updDto({ customerId: '9' }), headDoc());
    assert.deepEqual(head.customer, { kind: 'switch', customerId: '9' });
    assert.equal(head.customerId, 9n);
  });

  test('散客单 keep（原单本就无客户）：settlement 钳现结', () => {
    const head = mergeSaleHead(updDto(), headDoc({ customerId: null, settlement: 'cash' }));
    assert.equal(head.customerId, null);
    assert.equal(head.settlement, 'cash');
  });

  test('有客单 keep + 显式传 settlement = 改写结算', () => {
    const head = mergeSaleHead(updDto({ settlement: 'cash' }), headDoc());
    assert.equal(head.settlement, 'cash');
  });

  test('discountAmount 省略保持原优惠、显式传入才改写；remark 省略保持、传入改写', () => {
    const keep = mergeSaleHead(updDto(), headDoc());
    assert.equal(keep.discountAmount, '30.00');
    const rewrite = mergeSaleHead(updDto({ discountAmount: '0.66', remark: '新备注' }), headDoc());
    assert.equal(rewrite.discountAmount, '0.66');
    assert.equal(rewrite.remark, '新备注');
  });
});

describe('saleHeadChangedFields（头部真变字段清单，键序冻结）', () => {
  test('全同 → 空数组', () => {
    const head = mergeSaleHead(
      updDto({ saleDate: '2026-12-01' }),
      headDoc({ remark: null, settlement: 'cash', discountAmount: '30.00', customerId: null }),
    );
    assert.deepEqual(saleHeadChangedFields(head, headDoc({ customerId: null, remark: null, settlement: 'cash' })), []);
  });

  test('优惠等值不同刻度（30 vs 30.00）不算变', () => {
    const head = mergeSaleHead(updDto({ discountAmount: '30' }), headDoc());
    assert.deepEqual(saleHeadChangedFields(head, headDoc()), []);
  });

  test('单字段变 → 恰好一个键', () => {
    const cases: Array<[Partial<SalesUpdateDto>, string]> = [
      [{ customerId: '9' }, 'customerId'],
      [{ discountAmount: '1.00' }, 'discountAmount'],
      [{ saleDate: '2026-12-02' }, 'saleDate'],
      [{ settlement: 'cash' }, 'settlement'],
      [{ remark: '改' }, 'remark'],
      [{ remark: null }, 'remark'],
    ];
    for (const [over, key] of cases) {
      const head = mergeSaleHead(updDto(over), headDoc());
      assert.deepEqual(saleHeadChangedFields(head, headDoc()), [key], key);
    }
  });

  test('多变 → 固定键序 customerId, discountAmount, saleDate, settlement, remark', () => {
    const head = mergeSaleHead(
      updDto({ customerId: null, discountAmount: '1.00', saleDate: '2026-12-02', settlement: 'cash', remark: '改' }),
      headDoc(),
    );
    assert.deepEqual(saleHeadChangedFields(head, headDoc()), [
      'customerId',
      'discountAmount',
      'saleDate',
      'settlement',
      'remark',
    ]);
  });
});

describe('assertHeadCustomerUsable（retained 豁免停用客户）', () => {
  type HeadTx = Parameters<typeof assertHeadCustomerUsable>[0];

  const disabledRow = [{ id: 5n, status: CUSTOMER_STATUS.DISABLED }];
  const enabledRow = [{ id: 9n, status: CUSTOMER_STATUS.ENABLED }];

  function txReturning(rows: Array<{ id: bigint; status: string }>): HeadTx {
    return { $queryRaw: async () => rows } as unknown as HeadTx;
  }

  const noQuery = {
    $queryRaw: async () => {
      throw new Error('keep/walkin 不得查客户表');
    },
  } as unknown as HeadTx;

  it('keep / walkin：零查询直接放行', async () => {
    await assertHeadCustomerUsable(noQuery, { kind: 'keep' });
    await assertHeadCustomerUsable(noQuery, { kind: 'walkin' });
  });

  it('retained：客户已停用也放行（编辑挂留历史客户）', async () => {
    await assertHeadCustomerUsable(txReturning(disabledRow), { kind: 'retained', customerId: '5' });
  });

  it('switch：停用客户拒 CUSTOMER.DISABLED', async () => {
    await assert.rejects(
      () => assertHeadCustomerUsable(txReturning(disabledRow), { kind: 'switch', customerId: '5' }),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.CUSTOMER.DISABLED,
    );
  });

  it('switch：启用客户放行', async () => {
    await assertHeadCustomerUsable(txReturning(enabledRow), { kind: 'switch', customerId: '9' });
  });

  it('客户不存在拒 CUSTOMER.NOT_FOUND', async () => {
    await assert.rejects(
      () => assertHeadCustomerUsable(txReturning([]), { kind: 'switch', customerId: '99' }),
      (err: unknown) => err instanceof BizException && err.bizCode === ERR.CUSTOMER.NOT_FOUND,
    );
  });
});
