import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, PRODUCT_STATUS, UNIT_STATUS } from '@butler/api-contracts';
import type { ProductCreateDto } from '@butler/api-contracts';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import { nonNegativeQuantity } from '@butler/money-kernel';
import type { AuthUser } from '../../../../common/security/auth-context.js';
import type { OperationLogService } from '../../../../common/logger/operation-log.service.js';
import type { PrismaService } from '../../../../common/prisma/prisma.service.js';
import { ProductCreateService } from '../product-create.service.js';
import type { ProductInsertService } from '../product-insert.service.js';
import { productAuditSnapshot } from '../product-audit.js';
import { BizException } from '../../../../common/exceptions/biz.exception.js';

interface Captured {
  logs: Array<Record<string, unknown>>;
  inserts: Array<{ code: string; generated: boolean }>;

  unitQueries: number;
  events: string[];
}

type DetailFixture = {
  id: bigint;
  code: string;
  name: string;
  nameNorm: string;
  specNorm: string;
  aliases: string | null;
  categoryId: bigint | null;
  category: { name: string } | null;
  brandId: bigint | null;
  brand: { name: string } | null;
  spec: string | null;
  unitId: bigint;
  unit: { name: string } | null;
  salePrice: Prisma.Decimal;
  purchasePrice: Prisma.Decimal | null;
  minStock: Prisma.Decimal | null;
  maxStock: Prisma.Decimal | null;
  status: string;
  version: number;
  remark: string | null;
  creatorId: bigint;
  searchText: string;
  dupKey: string;
  createdAt: Date;
  updatedAt: Date;
  inventory: { qty: Prisma.Decimal } | null;
  inventoryRecords: Array<{ changeQty: Prisma.Decimal }>;
};

const row: DetailFixture = {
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

const detailSqlRow = (r: DetailFixture) => ({
  id: r.id,
  code: r.code,
  name: r.name,
  aliases: r.aliases,
  categoryId: r.categoryId,
  categoryName: r.category?.name ?? null,
  brandId: r.brandId,
  brandName: r.brand?.name ?? null,
  spec: r.spec,
  unitId: r.unitId,
  unitName: r.unit?.name ?? null,
  salePrice: r.salePrice.toString(),
  minStock: r.minStock?.toString() ?? null,
  maxStock: r.maxStock?.toString() ?? null,
  status: r.status,
  version: r.version,
  remark: r.remark,
  purchasePrice: r.purchasePrice?.toString() ?? null,
  createdAt: r.createdAt,
  stockQty: r.inventory?.qty?.toString() ?? null,
  initialQty: r.inventoryRecords[0]?.changeQty?.toString() ?? null,
});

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

const operator: AuthUser = { id: 1n, username: '测试员', name: '测试员', tokenVersion: 0 };

interface BuildOptions {
  failCodeOnce?: boolean;
  failWith?: unknown;
}

const build = (
  captured: Captured,
  seq: bigint | bigint[] = 1037n,
  options: BuildOptions = {},
): ProductCreateService => {
  let seqIndex = 0;
  const nextSeq = (): bigint =>
    Array.isArray(seq) ? seq[Math.min(seqIndex++, seq.length - 1)] : seq;

  let written: DetailFixture | undefined;
  let attempts = 0;
  const tx = {
    product: { findUnique: async () => written ?? row },
    unit: {
      findUnique: async () => {
        captured.unitQueries += 1;
        return { id: 1n, name: '箱', status: UNIT_STATUS.ENABLED };
      },
    },
    $queryRaw: async (q: unknown) => {
      const strings = Array.isArray(q)
        ? (q as string[])
        : ((q as { strings?: string[] })?.strings ?? []);
      if (strings.join('?').includes('FROM products p')) return [detailSqlRow(written ?? row)];
      return [{ seq: nextSeq() }];
    },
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

    $queryRaw: async () => {
      captured.events.push('orderNo');
      return [{ seq: nextSeq() }];
    },
    $executeRaw: async () => {
      captured.events.push('resync');
      return 0;
    },
    $transaction: async (cb: (tx: unknown) => Promise<unknown>) => {
      captured.events.push('transaction');
      return cb(tx);
    },
  } as unknown as PrismaService;

  const inserter = {
    applyCreation: async (
      _tx: unknown,
      input: { editable: { code: string }; openingQty: string | null; codeOrigin?: 'auto' | 'manual' },
    ) => {
      attempts += 1;
      const code = input.editable.code;
      captured.events.push('applyCreation:' + code);
      captured.inserts.push({ code, generated: input.codeOrigin === 'auto' });
      if (options.failWith !== undefined) throw options.failWith;
      if (options.failCodeOnce && attempts === 1) {
        throw new BizException(ERR.PRODUCT.CODE_EXISTS, '商品编码"' + code + '"已存在', {
          uniqueField: 'code',
        });
      }
      written = { ...row, code };
      return {
        ...written,
        openingQty:
          input.openingQty == null
            ? null
            : nonNegativeQuantity(input.openingQty, '期初库存', 'openingQty'),
      };
    },
  } as unknown as ProductInsertService;

  const opLog = {
    log: async (args: Record<string, unknown>) => {
      captured.logs.push(args);
    },
  } as unknown as OperationLogService;

  return new ProductCreateService(prisma, opLog, inserter);
};

describe('ProductCreateService.create · 自动编码取号', () => {
  it('自动编码先取号、再开业务事务（取号不在事务内）', async () => {
    const captured: Captured = { logs: [], inserts: [], unitQueries: 0, events: [] };
    await build(captured, 1037n).create(dto({ code: undefined }), operator);
    assert.deepEqual(captured.events.slice(0, 3), ['orderNo', 'transaction', 'applyCreation:P1037']);
    assert.equal(captured.inserts[0]?.code, 'P1037');
  });

  it('手填编码不取号、不碰计数器', async () => {
    const captured: Captured = { logs: [], inserts: [], unitQueries: 0, events: [] };
    await build(captured).create(dto({ code: 'T2001' }), operator);
    assert.ok(!captured.events.includes('orderNo'));
    assert.ok(!captured.events.includes('resync'));
    assert.deepEqual(captured.events, ['transaction', 'applyCreation:T2001']);
  });

  it('首次撞码：抬水位后重取一次并重开事务', async () => {
    const captured: Captured = { logs: [], inserts: [], unitQueries: 0, events: [] };
    await build(captured, [1001n, 2000n], { failCodeOnce: true }).create(
      dto({ code: undefined }),
      operator,
      );
    assert.deepEqual(captured.events, [
      'orderNo',
      'transaction',
      'applyCreation:P1001',
      'resync',
      'orderNo',
      'transaction',
      'applyCreation:P2000',
    ]);
    assert.deepEqual(
      captured.inserts.map((x) => x.code),
      ['P1001', 'P2000'],
    );
  });

  it('非编码冲突不重试、不抬水位', async () => {
    const captured: Captured = { logs: [], inserts: [], unitQueries: 0, events: [] };
    await assert.rejects(
      () =>
        build(captured, 1001n, {
          failWith: new BizException(ERR.PRODUCT.NAME_DUPLICATED, '已存在同名同规格的商品'),
        }).create(dto({ code: undefined }), operator),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.NAME_DUPLICATED,
    );
    assert.equal(captured.inserts.length, 1);
    assert.ok(!captured.events.includes('resync'));
  });
});

const detailOf = (captured: Captured): Record<string, unknown> =>
  captured.logs[0]?.detail as Record<string, unknown>;

describe('ProductCreateService.create · 审计日志', () => {
  it('手填编码：snapshot 是落库快照，且不出现 codeAutoAssigned', async () => {
    const captured: Captured = { logs: [], inserts: [], unitQueries: 0, events: [] };
    const dtoIn = dto({ code: 'T2001', initialQty: '3' });
    await build(captured).create(dtoIn, operator);

    const detail = detailOf(captured);
    assert.deepEqual(detail.snapshot, productAuditSnapshot(row));
    assert.equal(detail.codeAutoAssigned, undefined);

    assert.equal(detail.initialQty, '3.00');
    assert.equal(captured.inserts[0]?.generated, false);

    assert.equal(captured.unitQueries, 0);
  });

  it('自动编码：snapshot.code 取计数器号并标记 codeAutoAssigned（保留「系统分配」的唯一痕迹）', async () => {
    const captured: Captured = { logs: [], inserts: [], unitQueries: 0, events: [] };
    await build(captured, 1037n).create(dto({ code: undefined }), operator);

    const detail = detailOf(captured);
    assert.equal(captured.inserts[0]?.generated, true);
    assert.equal((detail.snapshot as { code: string }).code, 'P1037');
    assert.equal(detail.codeAutoAssigned, true);

    assert.equal(detail.initialQty, undefined);

    assert.equal(captured.unitQueries, 0);
  });

  it('日志的 targetDesc 带名称与编码，响应在事务内读全（不再另起一次回读）', async () => {
    const captured: Captured = { logs: [], inserts: [], unitQueries: 0, events: [] };
    const out = await build(captured).create(dto(), operator);
    assert.equal(captured.logs[0]?.targetDesc, '商品 T2001 得力 A4 复印纸 70g 500 张');

    assert.equal(out.id, '42');
    assert.equal(out.unitName, '箱');
    assert.equal(out.initialQty, '0.00');
    assert.equal(out.version, 1);
  });
});