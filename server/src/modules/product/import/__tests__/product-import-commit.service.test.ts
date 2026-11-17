import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { ProductImportCommitService } from '../product-import-commit.service.js';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import { hashIdempotencyRequest } from '../../../../common/idempotency-lite/request-hash.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { ProductInsertService } from '../../item/product-insert.service.js';
import type { OperationLogService } from '../../../system/operation-log.service.js';

const operator = { sub: '1', username: '测试员', name: '测试员', tokenVersion: 0 };

interface Harness {
  service: ProductImportCommitService;
  events: string[];
  codes: string[];
  txCount: () => number;
  counterInMain: () => boolean;
}

function build(
  existing?: { requestHash: string; responseJson: unknown },
  failFirstInsert = false,
): Harness {
  const events: string[] = [];
  const codes: string[] = [];
  let txCount = 0;
  let counterInMain = false;
  let insertCount = 0;

  const tx = {
    category: { findMany: async () => [] },
    unit: { findMany: async () => [{ id: 1n, name: '箱', status: 'enabled' }] },
    brand: { findMany: async () => [] },
    $queryRaw: (first: unknown) => {
      const text = Array.isArray(first) ? first.join('?') : String(first);
      if (/categories/.test(text)) {
        return Promise.resolve([{ kind: 'unit', id: 1n, name: '箱', parentId: null, status: 'enabled' }]);
      }
      if (/product_code_counters/.test(text)) {
        if (txCount >= 2) counterInMain = true;
        events.push('counter:reserve');
        return Promise.resolve([{ seq: 1002n }]);
      }
      return Promise.resolve([]);
    },
    $executeRaw: (first: unknown) => {
      const text = Array.isArray(first) ? first.join('?') : String(first);
      if (/product_code_counters/.test(text)) {
        if (txCount >= 2) counterInMain = true;
        events.push('counter:resync');
        return Promise.resolve(1);
      }
      return Promise.resolve(1);
    },
    $executeRawUnsafe: () => Promise.resolve(1),
    idempotencyKey: {
      create: async () => {
        events.push('idem:create');
        return {};
      },
    },
  };

  const prisma = {
    idempotencyKey: {
      findUnique: async () => existing ?? null,
    },
    $transaction: async (cb: (t: unknown) => Promise<unknown>) => {
      txCount += 1;
      events.push('tx:begin');
      const out = await cb(tx);
      events.push('tx:commit');
      return out;
    },
  } as unknown as PrismaService;

  const inserter = {
    insert: async (_tx: unknown, input: { code: string }) => {
      insertCount += 1;
      if (failFirstInsert && insertCount === 1) {
        throw new BizException(ERR.SYSTEM.ERROR, '模拟首行插入失败');
      }
      codes.push(input.code);
      events.push('insert:' + input.code);
      return { id: BigInt(codes.length), code: input.code };
    },
  } as unknown as ProductInsertService;

  const opLog = { log: async () => undefined } as unknown as OperationLogService;

  return {
    service: new ProductImportCommitService(prisma, inserter, opLog),
    events,
    codes,
    txCount: () => txCount,
    counterInMain: () => counterInMain,
  };
}

const row = (code: string, name: string, rowNo = 1) => ({
  row: rowNo,
  code,
  name,
  aliases: '',
  categoryPath: '',
  brandName: '',
  spec: '',
  unitName: '箱',
  salePrice: '1',
  initialQty: '1',
});

describe('ProductImportCommitService · 自动编码预分配', () => {
  it('自动行在 prepare 短事务里预分配号段，主事务不碰计数器', async () => {
    const h = build();
    const res = await h.service.commit(
      { rows: [row('', '导入A'), row('', '导入B')], options: { duplicatePolicy: 'error' }, idempotencyKey: 'k1' },
      operator as never,
    );

    assert.equal(h.txCount(), 2);
    assert.deepEqual(h.codes, ['P1001', 'P1002']);
    assert.equal(h.counterInMain(), false);
    const reserveAt = h.events.indexOf('counter:reserve');
    const firstInsertAt = h.events.findIndex((e) => e.startsWith('insert:'));
    assert.ok(reserveAt >= 0 && reserveAt < firstInsertAt, '预分配必须早于主事务插入');
    assert.equal(res.summary.imported, 2);
  });

  it('手填编码不预分配、不额外开短事务', async () => {
    const h = build();
    const res = await h.service.commit(
      { rows: [row('A-1', '导入A')], options: { duplicatePolicy: 'error' }, idempotencyKey: 'k2' },
      operator as never,
    );

    assert.equal(h.txCount(), 1);
    assert.deepEqual(h.codes, ['A-1']);
    assert.ok(!h.events.some((e) => e.startsWith('counter:')));
    assert.equal(res.summary.imported, 1);
  });

  it('同键重放直接返回快照，不预分配、不开事务', async () => {
    const dto = {
      rows: [row('', '导入A')],
      options: { duplicatePolicy: 'error' as const },
      idempotencyKey: 'k3',
    };
    const snapshot = { results: [], summary: { total: 0, imported: 0, failed: 0, skipped: 0 } };
    const h = build({
      requestHash: hashIdempotencyRequest({ ...dto, options: dto.options, idempotencyKey: undefined }),
      responseJson: snapshot,
    });
    const res = await h.service.commit(dto, operator as never);
    assert.deepEqual(res, snapshot);
    assert.equal(h.txCount(), 0);
    assert.ok(!h.events.some((e) => e.startsWith('counter:')));
  });
});

describe('ProductImportCommitService · 文件内重复判定不连坐', () => {
  it('同名前一行引用无效时，后一行仍可导入', async () => {
    const h = build();
    const res = await h.service.commit(
      {
        rows: [
          { ...row('', '同名导入品', 2), unitName: '不存在的单位' },
          row('', '同名导入品', 3),
        ],
        options: { duplicatePolicy: 'error' },
        idempotencyKey: 'k4',
      },
      operator as never,
    );

    assert.equal(res.summary.imported, 1);
    assert.equal(res.summary.failed, 1);
    const okRow = res.results.find((r) => r.row === 3);
    assert.equal(okRow?.status, 'imported');
    assert.ok(!okRow?.issues.some((i) => i.code === 'PRODUCT_IMPORT_DUP_IN_FILE'));
  });

  it('同编码前一行引用无效时，后一行仍可导入', async () => {
    const h = build();
    const res = await h.service.commit(
      {
        rows: [
          { ...row('A-1', '编码导入甲', 2), unitName: '不存在的单位' },
          row('A-1', '编码导入乙', 3),
        ],
        options: { duplicatePolicy: 'error' },
        idempotencyKey: 'k5',
      },
      operator as never,
    );

    assert.equal(res.summary.imported, 1);
    assert.equal(res.summary.failed, 1);
    const okRow = res.results.find((r) => r.row === 3);
    assert.equal(okRow?.status, 'imported');
    assert.ok(!okRow?.issues.some((i) => i.code === 'PRODUCT_CODE_EXISTS'));
  });

  it('失败：文件内同名 skip 时首行插入失败，后续行仍尝试导入', async () => {
    const h = build(undefined, true);
    const res = await h.service.commit(
      {
        rows: [row('', '首行失败重名品', 2), row('', '首行失败重名品', 3)],
        options: { duplicatePolicy: 'skip' },
        idempotencyKey: 'k7',
      },
      operator as never,
    );
    assert.equal(res.results.find((r) => r.row === 2)?.status, 'failed');
    assert.equal(res.results.find((r) => r.row === 3)?.status, 'imported');
    assert.equal(res.summary.imported, 1);
    assert.equal(res.summary.failed, 1);
  });

  it('两行均有效时首行导入、跳过策略下后续同名前缀行跳过', async () => {
    const h = build();
    const res = await h.service.commit(
      {
        rows: [row('', '重复导入品', 2), row('', '重复导入品', 3)],
        options: { duplicatePolicy: 'skip' },
        idempotencyKey: 'k6',
      },
      operator as never,
    );

    assert.equal(res.summary.imported, 1);
    assert.equal(res.summary.skipped, 1);
    assert.equal(res.results.find((r) => r.row === 2)?.status, 'imported');
    const skipped = res.results.find((r) => r.row === 3);
    assert.equal(skipped?.status, 'skipped');
    assert.ok(skipped?.issues.some((i) => i.code === 'PRODUCT_IMPORT_DUP_IN_FILE' && i.severity === 'warning'));
  });
});

