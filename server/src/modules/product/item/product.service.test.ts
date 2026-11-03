import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCT_STATUS, UNIT_STATUS } from '@butler/api-contracts';
import type { ProductCreateDto } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import type { InventoryService } from '../../inventory/stock/inventory.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { productAuditSnapshot } from './product-audit.js';
import type { ProductDetailRow } from './product-dto.js';
import type { ProductInsertService } from './product-insert.service.js';
import { ProductService } from './product.service.js';

// 建档用例的「写完之后」：审计日志必须带上落库快照（2026-11-03，与编辑的 before/after 同形）——
// 只记 initialQty/codeAutoAssigned 时，「建档时填的价/规格/别名」事后完全无痕。快照映射在 product-audit.test.ts 单独锁，这里锁接线。
// 直接 new 不挂 Nest：桩只实现对被调用的方法，漏调用即 TypeError，不静默放过。

interface Captured {
  logs: Array<Record<string, unknown>>;
  inserts: Array<{ code: string; generated: boolean }>;
  // 事务外的单位预检次数：只在「要取自动号」时才该发生一次（2026-11-03：手填编码不取号，也就不该为它付一次往返）
  unitQueries: number;
}

// 写后响应取的那一行（与 product-detail-row.loadProductDetailRow 的返回形状一致）：建档完成后事务内读全，
// 期初库存/价格历史/INIT 流水在这个时点已经写完，所以 qty 与 initialQty 都能拿到
const row: ProductDetailRow = {
  id: 42n,
  code: 'T2001',
  name: '得力 A4 复印纸',
  aliases: null,
  categoryId: null,
  category: null,
  brandId: null,
  brand: null,
  spec: '70g 500 张',
  unitId: 1n,
  unit: { name: '箱' },
  salePrice: new Prisma.Decimal('19.90'),
  purchasePrice: null,
  minStock: null,
  maxStock: null,
  status: PRODUCT_STATUS.ENABLED,
  version: 1,
  remark: null,
  creatorId: 1n,
  // include 不裁剪标量列：检索文本与判重键也跟着整行一起回来（响应不使用，但类型要求它们在）
  searchText: '得力 a4 复印纸 t2001',
  dupKey: '得力a4复印纸\u000170g500张\u0001',
  createdAt: new Date('2026-11-03T02:00:00.000Z'),
  updatedAt: new Date('2026-11-03T02:00:00.000Z'),
  inventory: null,
  inventoryRecords: [],
};

const dto = (over: Partial<ProductCreateDto> = {}): ProductCreateDto =>
  ({
    code: 'T2001',
    name: '得力 A4 复印纸',
    aliases: [],
    spec: '70g 500 张',
    categoryId: null,
    brandId: null,
    unitId: 1,
    salePrice: '19.90',
    purchasePrice: undefined,
    minStock: null,
    maxStock: null,
    status: PRODUCT_STATUS.ENABLED,
    remark: null,
    initialQty: null,
    ...over,
  }) as ProductCreateDto;

const operator: JwtUserPayload = { sub: '1', username: '测试员', name: '测试员', tokenVersion: 0 };

const build = (captured: Captured, seq = 1037n): ProductService => {
  // 事务内那次「读全」返回写进库的那一行（编码可能已被计数器改成 P+数字），所以 insert 之后要能拿到它
  let written: ProductDetailRow | undefined;
  const tx = { product: { findUnique: async () => written ?? row } };

  const prisma = {
    unit: {
      findUnique: async () => {
        captured.unitQueries += 1;
        return { id: 1n, name: '箱', status: UNIT_STATUS.ENABLED };
      },
    },
    // 自动取号：nextAutoCode 只读这一列（计数器 UPDATE ... RETURNING）
    $queryRaw: async () => [{ seq }],
    $executeRaw: async () => 0,
    $transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb(tx),
  } as unknown as PrismaService;

  const inserter = {
    insert: async (_tx: unknown, input: { code: string }, opts: { codeGenerated?: boolean }) => {
      captured.inserts.push({ code: input.code, generated: opts.codeGenerated === true });
      written = { ...row, code: input.code };
      return written;
    },
  } as unknown as ProductInsertService;

  const opLog = {
    log: async (args: Record<string, unknown>) => {
      captured.logs.push(args);
    },
  } as unknown as OperationLogService;

  return new ProductService(prisma, {} as InventoryService, opLog, inserter);
};

const detailOf = (captured: Captured): Record<string, unknown> =>
  captured.logs[0]?.detail as Record<string, unknown>;

describe('ProductService.create · 审计日志', () => {
  it('手填编码：after 是落库快照，且不出现 codeAutoAssigned', async () => {
    const captured: Captured = { logs: [], inserts: [], unitQueries: 0 };
    const dtoIn = dto({ code: 'T2001', initialQty: '3' });
    await build(captured).create(dtoIn, operator, '10.0.0.1');

    const detail = detailOf(captured);
    assert.deepEqual(detail.after, productAuditSnapshot(row));
    assert.equal(detail.codeAutoAssigned, undefined);
    // 审计记落库口径（2026-11-03）：期初库存写进 INIT 流水是 '3.00'，审计再记原始串 '3' 就变成两种写法
    assert.equal(detail.initialQty, '3.00');
    assert.equal(captured.inserts[0]?.generated, false);
    // 手填编码不取号，事务外的单位预检就该一次都不发生（事务内 lockProductUnit 仍会拦已停用单位）
    assert.equal(captured.unitQueries, 0);
  });

  it('自动编码：after.code 取计数器号并标记 codeAutoAssigned（保留「系统分配」的唯一痕迹）', async () => {
    const captured: Captured = { logs: [], inserts: [], unitQueries: 0 };
    await build(captured, 1037n).create(dto({ code: undefined }), operator, '10.0.0.1');

    const detail = detailOf(captured);
    assert.equal(captured.inserts[0]?.generated, true);
    assert.equal((detail.after as { code: string }).code, 'P1037');
    assert.equal(detail.codeAutoAssigned, true);
    // 没填期初就不记这个键（与「填了 0」区分：0 会作为用户意图留在日志里）
    assert.equal(detail.initialQty, undefined);
    // 自动号路径保留那次预检：它换来的是「单位明显无效时不白烧一个号」
    assert.equal(captured.unitQueries, 1);
  });

  it('日志的 targetDesc 带名称与编码，响应在事务内读全（不再另起一次回读）', async () => {
    const captured: Captured = { logs: [], inserts: [], unitQueries: 0 };
    const out = await build(captured).create(dto(), operator, '10.0.0.1');
    assert.equal(captured.logs[0]?.targetDesc, '商品 得力 A4 复印纸（T2001）');
    // 响应字段来自事务内那次 include：单位名/期初/版本都能带回来（此前只有提交后再查 detail 才有）
    assert.equal(out.id, 42);
    assert.equal(out.unitName, '箱');
    assert.equal(out.initialQty, '0.00');
    assert.equal(out.version, 1);
  });
});
