import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, PRODUCT_STATUS } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import type { InventoryService } from '../../inventory/stock/inventory.service.js';
import type { DuplicateCandidate } from './product-duplicate.js';
import {
  DUPLICATE_MESSAGES,
  ProductInsertService,
  duplicateHitsForLog,
  gateDuplicate,
  type InsertProductInput,
} from './product-insert.service.js';

// 建档命令（手工建档 / Excel 导入共用）的行为锁：confirmed 只跳过拦截不跳过判定、导入的弱匹配不拦、进货价权限过滤一次到写库与价格历史两端。
// 直接 new 不挂 Nest：桩只会被命令真用到的那几个方法命中，调用未断言的方法即报错（不静默放过漏改的依赖）。

interface Captured {
  created?: Record<string, unknown>;
  prices?: Array<Record<string, unknown>>;
}

const txStub = (
  captured: Captured,
  opts: { id?: bigint } = {},
): Prisma.TransactionClient =>
  ({
    product: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        captured.created = data;
        return {
          id: opts.id ?? 42n,
          code: String(data.code),
          name: String(data.name),
        };
      },
    },
    productPriceHistory: {
      createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        captured.prices = data;
        return { count: data.length };
      },
    },
  }) as unknown as Prisma.TransactionClient;

const inventoryStub = (): InventoryService => ({}) as unknown as InventoryService;

// permissions 缺 product.cost 即「无成本查看/写入权限」的角色
const operator = (permissions: string[] = []): JwtUserPayload => ({
  sub: '1',
  username: '测试员',
  name: '测试员',
  tokenVersion: 0,
  permissions,
});

const input = (over: Partial<InsertProductInput> = {}): InsertProductInput => ({
  // 手填编码（非 P+数字保留段）：命令里的形态闸门会拒保留段，自动号场景由调用方传 codeGenerated
  code: 'T1009',
  name: '农夫山泉 550ml',
  aliases: [],
  spec: '550ml',
  categoryId: null,
  brandId: null,
  unitId: 1n,
  salePrice: '2.00',
  purchasePrice: undefined,
  minStock: null,
  maxStock: null,
  status: PRODUCT_STATUS.ENABLED,
  remark: null,
  initialQty: null,
  creatorId: 1n,
  ...over,
});

// 强匹配（名称+规格+品牌全同）
const strongCandidate = (over: Partial<DuplicateCandidate> = {}): DuplicateCandidate => ({
  id: 7,
  code: 'P1001',
  name: '农夫山泉 550ml',
  spec: '550ml',
  brandName: null,
  ...over,
});

describe('ProductInsertService.insert（建档命令）', () => {
  it('未确认且命中强匹配：抛出 DUPLICATE_SUSPECT，一列都不写', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub());
    await assert.rejects(
      () =>
        service.insert(txStub(captured), input(), { candidates: [strongCandidate()] }, operator()),
      (e: unknown) => {
        const err = e as { bizCode?: string; bizMessage?: string };
        assert.equal(err.bizCode, ERR.PRODUCT.DUPLICATE_SUSPECT);
        assert.equal(err.bizMessage, DUPLICATE_MESSAGES.create.strong);
        return true;
      },
    );
    assert.equal(captured.created, undefined);
  });

  it('已确认且命中：放行建档，并把命中明细回给调用方写审计（不是只回一个布尔）', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub());
    const result = await service.insert(
      txStub(captured),
      input(),
      { confirmed: true, candidates: [strongCandidate()] },
      operator(),
    );
    assert.equal(result.confirmedHit, true);
    assert.equal(result.duplicate.level, 'strong');
    assert.deepEqual(
      result.duplicate.items.map((i) => i.code),
      ['P1001'],
    );
    assert.equal(captured.created?.code, 'T1009');
  });

  it('未确认但只是弱匹配（同名不同规格）：建档照拦（手工建档口径）', async () => {
    const service = new ProductInsertService(inventoryStub());
    await assert.rejects(
      () =>
        service.insert(
          txStub({}),
          input(),
          { candidates: [strongCandidate({ spec: '1L' })] },
          operator(),
        ),
      (e: unknown) => (e as { bizCode?: string }).bizCode === ERR.PRODUCT.DUPLICATE_SUSPECT,
    );
  });

  it('weakBlocks: false（导入口径）：弱匹配只提示不拦，也不算「已确认」', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub());
    const result = await service.insert(
      txStub(captured),
      input(),
      { candidates: [strongCandidate({ spec: '1L' })], weakBlocks: false },
      operator(),
    );
    assert.equal(result.confirmedHit, false);
    assert.equal(result.duplicate.level, 'weak');
    assert.ok(captured.created);
  });

  it('无 product.cost：写库不带进货价，价格历史也只有售价一行（权限过滤只做一次）', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub());
    await service.insert(
      txStub(captured),
      input({ purchasePrice: '8.00' }),
      { candidates: [] },
      operator(['product.manage']),
    );
    assert.equal('purchasePrice' in (captured.created ?? {}), false);
    assert.deepEqual(
      captured.prices?.map((p) => p.target),
      ['sale'],
    );
  });

  it('有 product.cost：进货价同时进写库与价格历史', async () => {
    const captured: Captured = {};
    const service = new ProductInsertService(inventoryStub());
    await service.insert(
      txStub(captured),
      input({ purchasePrice: '8.00' }),
      { candidates: [] },
      operator(['product.manage', 'product.cost']),
    );
    assert.equal(captured.created?.purchasePrice, '8.00');
    assert.deepEqual(
      captured.prices?.map((p) => p.target),
      ['sale', 'purchase'],
    );
    assert.equal(captured.prices?.[1].toPrice, '8.00');
  });
});

describe('gateDuplicate', () => {
  it('none 恒不拦、不算确认', () => {
    assert.equal(gateDuplicate({ level: 'none', items: [] }, {}, DUPLICATE_MESSAGES.create), false);
  });

  it('weakBlocks: false 只对弱匹配生效，强匹配仍拦', () => {
    assert.equal(
      gateDuplicate({ level: 'weak', items: [] }, { weakBlocks: false }, DUPLICATE_MESSAGES.create),
      false,
    );
    assert.throws(
      () =>
        gateDuplicate(
          { level: 'strong', items: [] },
          { weakBlocks: false },
          DUPLICATE_MESSAGES.create,
        ),
      (e: unknown) => (e as { bizCode?: string }).bizCode === ERR.PRODUCT.DUPLICATE_SUSPECT,
    );
  });
});

describe('duplicateHitsForLog', () => {
  it('明细上限 5 条、总数照记（同名商品成百时日志不跟着涨）', () => {
    const items = Array.from({ length: 7 }, (_, i) => ({
      id: i + 1,
      code: `P100${i}`,
      name: '农夫山泉',
      spec: null,
      brandName: null,
    }));
    const log = duplicateHitsForLog({ level: 'weak', items });
    assert.equal(log.duplicateHitCount, 7);
    assert.equal(log.duplicateHits.length, 5);
    assert.equal(log.duplicateLevel, 'weak');
  });
});
