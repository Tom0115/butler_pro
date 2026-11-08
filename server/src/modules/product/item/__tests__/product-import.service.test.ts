import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { OperationLogService } from '../../../system/operation-log.service.js';
import type { ProductInsertService } from '../write/product-insert.service.js';
import type { MasterDataBrandService } from '../../master-data/master-data-brand.service.js';
import { ProductImportService } from '../lifecycle/product-import.service.js';

interface InsertRecord {
  code: string;
  name: string;
  aliases: string[];
  brandId: bigint | null;
  initialQty: string | null;
}

interface Stub {
  categories?: Array<{ id: bigint; name: string; parentId: bigint | null }>;
  units?: Array<{ id: bigint; name: string; status: string }>;
  existingCodes?: Array<{ code: string }>;
  dupCodeFor?: string;
  brandUseCount?: number;
  onInsert?: (rec: InsertRecord) => { code: string; id: bigint };
  ensureResult?: (name: string) => { id: bigint; name: string; created: boolean };
}

function build(stub: Stub = {}) {
  const inserted: InsertRecord[] = [];
  const deletedBrands: bigint[] = [];
  const ensured: string[] = [];
  const logs: Array<Record<string, unknown>> = [];

  const txStub = { $executeRaw: async () => 0 };
  const prisma = {
    category: {
      findMany: async () => stub.categories ?? [{ id: 1n, name: '电气', parentId: null }],
    },
    unit: {
      findMany: async () => stub.units ?? [{ id: 10n, name: '台', status: 'enabled' }],
    },
    brand: {
      findMany: async () => [],
      delete: async ({ where }: { where: { id: bigint } }) => {
        deletedBrands.push(where.id);
      },
    },
    $queryRaw: async (first: unknown) => {
      if (Array.isArray(first)) return [{ seq: 1001n }];
      return stub.existingCodes ?? [];
    },
    product: {
      findUnique: async () => (stub.dupCodeFor != null ? { code: stub.dupCodeFor } : null),
      count: async () => stub.brandUseCount ?? 0,
    },
    $transaction: async (arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: unknown) => Promise<unknown>)(txStub)
        : Promise.all(arg as Promise<unknown>[]),
  };

  const inserter = {
    insert: async (_tx: unknown, input: InsertRecord) => {
      inserted.push({
        code: input.code,
        name: input.name,
        aliases: input.aliases,
        brandId: input.brandId,
        initialQty: input.initialQty,
      });
      if (stub.onInsert) return stub.onInsert(input);
      return { code: input.code, id: 42n };
    },
  };

  const brands = {
    ensure: async ({ name }: { name: string }) => {
      ensured.push(name);
      return stub.ensureResult ? stub.ensureResult(name) : { id: 77n, name, created: false };
    },
  };

  const opLog = {
    log: async (entry: Record<string, unknown>) => {
      logs.push(entry);
    },
  };

  const service = new ProductImportService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
    inserter as unknown as ProductInsertService,
    brands as unknown as MasterDataBrandService,
  );

  return { service, inserted, deletedBrands, ensured, logs };
}

const OPERATOR = { sub: '1', userId: 1, username: 'tester', roleName: 'admin', permissions: [] } as never;
const IP = '127.0.0.1';

describe('ProductImportService.import 生产级行为', () => {
  it('好行：自动编码 + 手填编码都成功，results 按 row 有序，写一次汇总审计', async () => {
    const { service, inserted, logs } = build();
    const out = await service.import(
      [
        { row: 1, code: '', name: '好甲', unitName: '台', salePrice: '10.00' },
        { row: 2, code: 'M1', name: '好乙', unitName: '台', salePrice: '1' },
      ],
      OPERATOR,
      IP,
    );
    assert.equal(out.successCount, 2);
    assert.equal(out.failCount, 0);
    assert.deepEqual(
      out.results.map((r) => [r.row, r.success, r.code]),
      [
        [1, true, 'P1001'],
        [2, true, 'M1'],
      ],
    );
    assert.equal(inserted.length, 2);
    assert.equal(logs.length, 1);
    const detail = logs[0].detail as Record<string, unknown>;
    assert.equal(detail.successCount, 2);
  });

  it('下限 > 上限 → 行级失败，文案明确', async () => {
    const { service } = build();
    const out = await service.import(
      [{ row: 1, code: '', name: 'x', unitName: '台', salePrice: '1', minStock: '100', maxStock: '10' }],
      OPERATOR,
      IP,
    );
    assert.equal(out.successCount, 0);
    assert.match(out.results[0].message, /库存下限不能大于上限/);
  });

  it('单位不存在 → 行级失败', async () => {
    const { service } = build();
    const out = await service.import(
      [{ row: 1, code: '', name: 'x', unitName: '不存在的单位', salePrice: '1' }],
      OPERATOR,
      IP,
    );
    assert.equal(out.successCount, 0);
    assert.match(out.results[0].message, /不存在/);
  });

  it('批内重名：第二行失败、不落库；第一行成功', async () => {
    const { service, inserted } = build();
    const out = await service.import(
      [
        { row: 1, code: '', name: '同名', spec: '规格', unitName: '台', salePrice: '1' },
        { row: 2, code: '', name: '同名', spec: '规格', unitName: '台', salePrice: '1' },
      ],
      OPERATOR,
      IP,
    );
    assert.equal(out.successCount, 1);
    assert.equal(out.failCount, 1);
    assert.match(out.results[1].message, /重名/);
    assert.equal(inserted.length, 1);
  });

  it('撞库存同名（NAME_DUPLICATED）→ 文案带占用编码，dupSkippedRows 计入审计', async () => {
    const { service, logs } = build({
      dupCodeFor: 'P1009',
      onInsert: () => {
        throw new BizException(ERR.PRODUCT.NAME_DUPLICATED, '商品已存在', {
          uniqueField: 'dup_key',
          dupKey: 'k',
        });
      },
    });
    const out = await service.import(
      [{ row: 1, code: '', name: '重复品', unitName: '台', salePrice: '1' }],
      OPERATOR,
      IP,
    );
    assert.equal(out.successCount, 0);
    assert.match(out.results[0].message, /已存在同名同规格商品（编码 P1009）/);
    const detail = logs[0].detail as Record<string, unknown>;
    assert.equal(detail.duplicateSkippedRows, 1);
  });

  it('系统错误不外泄：非业务异常 → 通用文案 + 计入 systemErrorRows，绝不透出原始报错', async () => {
    const { service, logs } = build({
      onInsert: () => {
        throw new Error('boom-内部 SQL 细节');
      },
    });
    const out = await service.import(
      [{ row: 1, code: '', name: '炸', unitName: '台', salePrice: '1' }],
      OPERATOR,
      IP,
    );
    assert.equal(out.successCount, 0);
    assert.equal(out.results[0].message, '系统处理失败，请稍后重试（该行未导入）');
    assert.doesNotMatch(out.results[0].message, /boom/);
    const detail = logs[0].detail as Record<string, unknown>;
    assert.equal(detail.systemErrorRows, 1);
  });

  it('results 按 row 升序（输入乱序）', async () => {
    const { service } = build();
    const out = await service.import(
      [
        { row: 9, code: '', name: 'a', unitName: '不存在', salePrice: '1' },
        { row: 3, code: '', name: 'b', unitName: '不存在', salePrice: '1' },
      ],
      OPERATOR,
      IP,
    );
    assert.deepEqual(
      out.results.map((r) => r.row),
      [3, 9],
    );
  });

  it('品牌自动建后若本批未真正引用则回收（cleanup 删除 0 引用品牌）', async () => {
    const { service, ensured, deletedBrands } = build({
      brandUseCount: 0,
      ensureResult: (name) => ({ id: 88n, name, created: true }),
    });
    const out = await service.import(
      [{ row: 1, code: '', name: '带牌', brandName: '新牌XYZ', unitName: '台', salePrice: '1' }],
      OPERATOR,
      IP,
    );
    assert.equal(out.successCount, 1);
    assert.deepEqual(ensured, ['新牌XYZ']);
    assert.deepEqual(deletedBrands, [88n]);
  });
});
