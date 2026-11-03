import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCT_STATUS, UNIT_STATUS } from '@butler/api-contracts';
import type { ProductCreateDto, ProductDto } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import type { InventoryService } from '../../inventory/stock/inventory.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { productAuditSnapshot } from './product-audit.js';
import type { InsertProductResult } from './product-insert.service.js';
import { ProductInsertService } from './product-insert.service.js';
import { ProductQueryService } from './product-query.service.js';
import { ProductService } from './product.service.js';

// 建档用例的「写完之后」：审计日志必须带上落库快照（2026-11-03，与编辑的 before/after 同形）——
// 只记 initialQty/codeAutoAssigned 时，「建档时填的价/规格/别名」事后完全无痕。快照映射在 product-audit.test.ts 单独锁，这里锁接线。
// 直接 new 不挂 Nest：桩只实现对被调用的方法，漏调用即 TypeError，不静默放过。

interface Captured {
  logs: Array<Record<string, unknown>>;
  inserts: Array<{ code: string; generated: boolean }>;
}

const row: InsertProductResult = {
  id: 42n,
  code: 'T2001',
  name: '得力 A4 复印纸',
  spec: '70g 500 张',
  aliases: null,
  categoryId: null,
  brandId: null,
  unitId: 1n,
  minStock: null,
  maxStock: null,
  salePrice: new Prisma.Decimal('19.90'),
  status: PRODUCT_STATUS.ENABLED,
  remark: null,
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
  const prisma = {
    unit: {
      findUnique: async () => ({ id: 1n, name: '箱', status: UNIT_STATUS.ENABLED }),
    },
    // 自动取号：nextAutoCode 只读这一列（计数器 UPDATE ... RETURNING）
    $queryRaw: async () => [{ seq }],
    $executeRaw: async () => 0,
    $transaction: async (cb: (tx: unknown) => Promise<unknown>) => cb({}),
  } as unknown as PrismaService;

  const inserter = {
    insert: async (_tx: unknown, input: { code: string }, opts: { codeGenerated?: boolean }) => {
      captured.inserts.push({ code: input.code, generated: opts.codeGenerated === true });
      return { ...row, code: input.code };
    },
  } as unknown as ProductInsertService;

  const opLog = {
    log: async (args: Record<string, unknown>) => {
      captured.logs.push(args);
    },
  } as unknown as OperationLogService;

  const query = {
    detail: async (id: number) => ({ id }) as ProductDto,
  } as unknown as ProductQueryService;

  return new ProductService(prisma, {} as InventoryService, opLog, query, inserter);
};

const detailOf = (captured: Captured): Record<string, unknown> =>
  captured.logs[0]?.detail as Record<string, unknown>;

describe('ProductService.create · 审计日志', () => {
  it('手填编码：after 是落库快照，且不出现 codeAutoAssigned', async () => {
    const captured: Captured = { logs: [], inserts: [] };
    const dtoIn = dto({ code: 'T2001', initialQty: '3' });
    await build(captured).create(dtoIn, operator, '10.0.0.1');

    const detail = detailOf(captured);
    assert.deepEqual(detail.after, productAuditSnapshot(row));
    assert.equal(detail.codeAutoAssigned, undefined);
    assert.equal(detail.initialQty, '3');
    assert.equal(captured.inserts[0]?.generated, false);
  });

  it('自动编码：after.code 取计数器号并标记 codeAutoAssigned（保留「系统分配」的唯一痕迹）', async () => {
    const captured: Captured = { logs: [], inserts: [] };
    await build(captured, 1037n).create(dto({ code: undefined }), operator, '10.0.0.1');

    const detail = detailOf(captured);
    assert.equal(captured.inserts[0]?.generated, true);
    assert.equal((detail.after as { code: string }).code, 'P1037');
    assert.equal(detail.codeAutoAssigned, true);
    // 没填期初就不记这个键（与「填了 0」区分：0 会作为用户意图留在日志里）
    assert.equal(detail.initialQty, undefined);
  });

  it('日志的 targetDesc 带名称与编码，响应走到详情回读', async () => {
    const captured: Captured = { logs: [], inserts: [] };
    const out = await build(captured).create(dto(), operator, '10.0.0.1');
    assert.equal(captured.logs[0]?.targetDesc, '商品 得力 A4 复印纸（T2001）');
    assert.equal(out.id, 42);
  });
});
