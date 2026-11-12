import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCT_STATUS, UNIT_STATUS } from '@butler/api-contracts';
import type { ProductCreateDto } from '@butler/api-contracts';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import type { JwtUserPayload } from '../../../auth/auth.decorators.js';
import type { InventoryService } from '../../../inventory/stock/inventory.service.js';
import type { OperationLogService } from '../../../system/operation-log.service.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import { productAuditSnapshot } from '../product-shared.js';
import type { ProductDetailRow } from '../product-shared.js';
import type { ProductInsertService } from '../product-insert.service.js';
import { ProductService } from '../product.service.js';

interface Captured {
  logs: Array<Record<string, unknown>>;
  inserts: Array<{ code: string; generated: boolean }>;

  unitQueries: number;
}

const row: ProductDetailRow = {
  id: 42n,
  code: 'T2001',
  name: '得力 A4 复印纸',
  nameNorm: '得力a4复印纸',
  specNorm: '70g500张',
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

  let written: ProductDetailRow | undefined;
  const tx = {
    product: { findUnique: async () => written ?? row },
    unit: {
      findUnique: async () => {
        captured.unitQueries += 1;
        return { id: 1n, name: '箱', status: UNIT_STATUS.ENABLED };
      },
    },
    $queryRaw: async () => [{ seq }],
    $executeRaw: async () => 0,
    $executeRawUnsafe: async () => 0,
  };

  const prisma = {
    unit: {
      findUnique: async () => {
        captured.unitQueries += 1;
        return { id: 1n, name: '箱', status: UNIT_STATUS.ENABLED };
      },
    },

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

    assert.equal(detail.initialQty, '3.00');
    assert.equal(captured.inserts[0]?.generated, false);

    assert.equal(captured.unitQueries, 0);
  });

  it('自动编码：after.code 取计数器号并标记 codeAutoAssigned（保留「系统分配」的唯一痕迹）', async () => {
    const captured: Captured = { logs: [], inserts: [], unitQueries: 0 };
    await build(captured, 1037n).create(dto({ code: undefined }), operator, '10.0.0.1');

    const detail = detailOf(captured);
    assert.equal(captured.inserts[0]?.generated, true);
    assert.equal((detail.after as { code: string }).code, 'P1037');
    assert.equal(detail.codeAutoAssigned, true);

    assert.equal(detail.initialQty, undefined);

    assert.equal(captured.unitQueries, 1);
  });

  it('日志的 targetDesc 带名称与编码，响应在事务内读全（不再另起一次回读）', async () => {
    const captured: Captured = { logs: [], inserts: [], unitQueries: 0 };
    const out = await build(captured).create(dto(), operator, '10.0.0.1');
    assert.equal(captured.logs[0]?.targetDesc, '商品 得力 A4 复印纸（T2001）');

    assert.equal(out.id, 42);
    assert.equal(out.unitName, '箱');
    assert.equal(out.initialQty, '0.00');
    assert.equal(out.version, 1);
  });
});
