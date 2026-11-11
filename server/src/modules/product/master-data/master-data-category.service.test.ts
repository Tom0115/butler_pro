import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORY_MAX_LEVEL, CATEGORY_SORT_ORDER_MAX, ERR, LOG_ACTIONS, type CategoryUpdateDto } from '@butler/api-contracts';
import { MasterDataCategoryService } from './master-data-category.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { logger } from '../../../common/logger';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { normalizeForDup } from '../../../common/utils/name-dup.js';

function prismaError(code: string): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(`测试错误 ${code}`, {
    code,
    clientVersion: 'test',
  });
}

type CategoryRow = {
  id: bigint;
  parentId: bigint | null;
  name: string;
  sortOrder: number;
  version: number;
};
type LogEntry = Record<string, unknown>;

function row(
  id: number,
  parentId: number | null,
  name?: string,
  sortOrder?: number,
  version?: number,
): CategoryRow {
  return {
    id: BigInt(id),
    parentId: parentId == null ? null : BigInt(parentId),
    name: name ?? `C${id}`,
    sortOrder: sortOrder ?? id,
    version: version ?? 0,
  };
}

const CHAIN: CategoryRow[] = [
  row(1, null),
  row(2, 1),
  row(3, 2),
  row(4, 3),
  row(5, 4),
];

function stubService(opts: {
  rows?: CategoryRow[];
  referenced?: boolean;
  refCount?: number;
  deleteCount?: number;
  deleteThrows?: unknown;
  updateThrows?: unknown;
  createThrows?: unknown;

  bulkAffected?: number;
  logs?: LogEntry[];
  captured?: {
    create?: Record<string, unknown>;
    update?: Record<string, unknown>;
    treeSelect?: Record<string, unknown>;
    sortOrders?: { id: bigint; sortOrder: number }[];

    sortParams?: unknown[];

    sortSql?: string;

    txOptions?: unknown;

    lockTimeout?: unknown;
  };
}) {
  const rows = opts.rows ?? [];
  const logs = opts.logs ?? [];

  const state = { lockCalls: 0, locked: false, ops: [] as { op: string; locked: boolean }[] };
  const mark = (op: string) => {
    state.ops.push({ op, locked: state.locked });
  };
  const prisma = {

    $transaction: async <T>(fn: (tx: unknown) => Promise<T>, options?: unknown): Promise<T> => {
      if (opts.captured) opts.captured.txOptions = options;
      return fn(prisma);
    },

    $executeRaw: async (first: unknown, ...rest: unknown[]) => {
      const isTemplate = Array.isArray(first);
      const sql = isTemplate
        ? (first as string[]).join('?')
        : ((first as { sql?: string })?.sql ?? '');

      if (sql.includes('set_config')) {
        if (opts.captured) opts.captured.lockTimeout = rest[0] ?? (first as { values?: unknown[] })?.values?.[0];
        return 0;
      }
      if (sql.includes('pg_advisory_xact_lock')) {
        state.lockCalls += 1;
        state.locked = true;
        return 1;
      }
      mark('category.bulkSort');
      if (opts.updateThrows) throw opts.updateThrows;
      const values = (isTemplate ? rest : ((first as { values?: unknown[] })?.values ?? [])) as unknown[];
      const pairs: { id: bigint; sortOrder: number }[] = [];
      for (let i = 0; i + 1 < values.length; i += 2) {
        pairs.push({ id: values[i] as bigint, sortOrder: Number(values[i + 1]) });
      }
      if (opts.captured?.sortOrders) opts.captured.sortOrders.push(...pairs);
      if (opts.captured) {
        opts.captured.sortParams = values;
        opts.captured.sortSql = sql;
      }
      return opts.bulkAffected ?? pairs.length;
    },
    category: {
      findMany: async (args?: { where?: { id?: { in?: bigint[] } }; select?: Record<string, unknown> }) => {
        mark('category.findMany');
        if (args?.select && !args.where && opts.captured) opts.captured.treeSelect = args.select;
        const inIds = args?.where?.id?.in;
        const picked = inIds ? rows.filter((r) => inIds.includes(r.id)) : rows;
        return picked.map((r) => ({ ...r }));
      },
      findUnique: async (args?: { where?: { id?: bigint } }) => {
        mark('category.findUnique');
        const hit = rows.find((r) => r.id === args?.where?.id);
        if (!hit) return null;

        const parent =
          hit.parentId == null ? null : (rows.find((r) => r.id === hit.parentId) ?? null);
        return { ...hit, parent: parent ? { name: parent.name } : null };
      },
      count: async (args?: { where?: { parentId?: bigint | null } }) => {
        mark('category.count');
        if (args?.where && 'parentId' in args.where) {
          return rows.filter((r) => r.parentId === (args.where!.parentId ?? null)).length;
        }
        return rows.length;
      },
      create: async (args: { data: Record<string, unknown> }) => {
        mark('category.create');
        if (opts.createThrows) throw opts.createThrows;
        if (opts.captured) opts.captured.create = args.data;
        return {
          id: 990n,
          parentId: args.data.parentId as bigint | null,
          name: args.data.name as string,
          sortOrder: args.data.sortOrder as number,
        };
      },
      update: async (args: { where: { id: bigint }; data: Record<string, unknown> }) => {
        mark('category.update');
        if (opts.updateThrows) throw opts.updateThrows;
        if (opts.captured?.sortOrders && args.data.sortOrder != null) {
          opts.captured.sortOrders.push({
            id: args.where.id,
            sortOrder: args.data.sortOrder as number,
          });
        }
        if (opts.captured) opts.captured.update = args.data;
        const cur = rows.find((r) => r.id === args.where.id);
        return {
          id: args.where.id,
          parentId: (args.data.parentId as bigint | null | undefined) ?? cur?.parentId ?? null,
          name: (args.data.name as string | undefined) ?? cur?.name ?? '',
          sortOrder: (args.data.sortOrder as number | undefined) ?? cur?.sortOrder ?? 0,
        };
      },
      deleteMany: async () => {
        mark('category.deleteMany');
        if (opts.deleteThrows) throw opts.deleteThrows;
        return { count: opts.deleteCount ?? 1 };
      },

      updateManyAndReturn: async (args: {
        where: { id: bigint; version: number };
        data: Record<string, unknown>;
      }) => {
        mark('category.updateManyAndReturn');
        if (opts.updateThrows) throw opts.updateThrows;
        const cur = rows.find((r) => r.id === args.where.id);
        if (!cur || cur.version !== args.where.version) return [];
        const data = args.data;
        if (opts.captured) opts.captured.update = data;
        const next = {
          id: cur.id,
          parentId:
            data.parentId !== undefined ? (data.parentId as bigint | null) : cur.parentId,
          name: (data.name as string | undefined) ?? cur.name,
          sortOrder:
            data.sortOrder !== undefined
              ? (data.sortOrder as number)
              : cur.sortOrder,
          version: cur.version + 1,
        };

        return [next];
      },
    },
    product: {
      findFirst: async () => {
        mark('product.findFirst');
        return opts.referenced ? { id: 7n } : null;
      },
      count: async () => {
        mark('product.count');
        return opts.refCount ?? 0;
      },
    },
  };
  const opLog = {
    log: async (entry: LogEntry) => {
      logs.push(entry);
    },
  };
  const service = new MasterDataCategoryService(
    prisma as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
  return { service, logs, state };
}

const operator = { sub: '1', username: 'tester' } as never;
const IP = '127.0.0.1';

const isBizError = (code: string, pattern?: RegExp) => (e: unknown) =>
  e instanceof BizException &&
  e.bizCode === code &&
  (pattern === undefined || pattern.test(e.bizMessage));

describe('category create', () => {
  it('第 6 级拒（父级深度 5 + 1 > 上限），文案带"上级已在第 5 级"', async () => {
    const { service } = stubService({ rows: CHAIN });
    await assert.rejects(
      () => service.create({ name: '插座', parentId: 5 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_LEVEL_EXCEEDED, /该上级已在第 5 级，不能再建子级/),
    );
  });

  it('第 5 级过，且缺省 sortOrder = 同级末位 + 1', async () => {
    const captured: { create?: Record<string, unknown> } = {};
    const { service } = stubService({ rows: CHAIN, captured });
    await service.create({ name: '插座', parentId: 4 }, operator, IP);
    assert.equal(captured.create?.parentId, 4n);

    assert.equal(captured.create?.sortOrder, 6);
  });

  it('父级不存在 → CATEGORY_NOT_FOUND', async () => {
    const { service } = stubService({ rows: CHAIN });
    await assert.rejects(
      () => service.create({ name: '插座', parentId: 404 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_NOT_FOUND),
    );
  });

  it('读取与写入全部发生在结构锁之后（锁顺序是正确性前提，不是装饰）', async () => {
    const { service, state } = stubService({ rows: CHAIN });
    await service.create({ name: '插座', parentId: 4 }, operator, IP);
    assert.equal(state.lockCalls, 1);
    assert.deepEqual(state.ops.slice(0, 2), [
      { op: 'category.count', locked: true },
      { op: 'category.findMany', locked: true },
    ]);
    assert.deepEqual(
      state.ops.filter((o) => !o.locked),
      [],
      '任何一次读写跑在锁外都会让"同级 max+1 / 重名预检"失效',
    );
  });

  it('显式 sortOrder = 0 原样落库（0 是合法序号，不能被 || 或 ?? 逻辑吞掉）', async () => {
    const captured: { create?: Record<string, unknown> } = {};
    const { service } = stubService({ rows: CHAIN, captured });
    await service.create({ name: '插座', parentId: 4, sortOrder: 0 }, operator, IP);
    assert.equal(captured.create?.sortOrder, 0);
  });

  it('显式 sortOrder 不被"同级末位"覆盖', async () => {
    const captured: { create?: Record<string, unknown> } = {};
    const { service } = stubService({ rows: CHAIN, captured });
    await service.create({ name: '插座', parentId: 4, sortOrder: 42 }, operator, IP);
    assert.equal(captured.create?.sortOrder, 42);
  });

  it('DB 唯一索引兜底（P2002）→ NAME_DUPLICATED，不裸抛 500', async () => {
    const { service } = stubService({ rows: CHAIN, createThrows: prismaError('P2002') });
    await assert.rejects(
      () => service.create({ name: '插座', parentId: 4 }, operator, IP),
      isBizError(ERR.PRODUCT.NAME_DUPLICATED, /同级下已存在同名分类/),
    );
  });

  it('上级被并发删除（P2003）→ CATEGORY_NOT_FOUND，不裸抛 500', async () => {
    const { service } = stubService({ rows: CHAIN, createThrows: prismaError('P2003') });
    await assert.rejects(
      () => service.create({ name: '插座', parentId: 4 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_NOT_FOUND, /上级分类不存在/),
    );
  });

  it('一级建档：审计带「（一级）」，detail 的 parentId/parentName 均为 null', async () => {
    const logs: LogEntry[] = [];
    const { service } = stubService({ rows: [row(1, null, '家电')], logs });
    await service.create({ name: '五金', parentId: null }, operator, IP);
    assert.equal(logs[0]?.targetDesc, '分类 五金（一级）');

    assert.deepEqual(logs[0]?.detail, { parentId: null, parentName: null, sortOrder: 2 });
  });

  it('子级建档：审计带上级名，detail 记 parentId（父级改名后名字会失效）', async () => {
    const logs: LogEntry[] = [];
    const { service } = stubService({ rows: [row(1, null, '家电')], logs });
    await service.create({ name: '插座', parentId: 1 }, operator, IP);
    assert.equal(logs[0]?.targetDesc, '分类 插座（上级：家电）');
    assert.deepEqual(logs[0]?.detail, { parentId: 1, parentName: '家电', sortOrder: 1 });
  });
});

describe('category update 防环与深度', () => {
  it('移动到自身 → CATEGORY_CYCLE（不是 LEVEL_EXCEEDED）', async () => {
    const { service } = stubService({ rows: CHAIN });
    await assert.rejects(
      () => service.update({ id: 3, name: 'C3', parentId: 3, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_CYCLE),
    );
  });

  it('移动到自己的子孙下 → CATEGORY_CYCLE', async () => {
    const { service } = stubService({ rows: CHAIN });
    await assert.rejects(
      () => service.update({ id: 2, name: 'C2', parentId: 4, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_CYCLE),
    );
  });

  it('移动后分支过深 → LEVEL_EXCEEDED（目标父级深度 5 + 自身 1 + 子树 1 = 7）', async () => {

    const rows = [...CHAIN, row(6, null), row(7, 6)];
    const { service } = stubService({ rows });
    await assert.rejects(
      () => service.update({ id: 6, name: 'C6', parentId: 5, version: 0 }, operator, IP),

      isBizError(ERR.PRODUCT.CATEGORY_LEVEL_EXCEEDED, /移动后该分支将到第 7 级/),
    );
  });

  it('刚好 5 级放行（同级移动：4 挂到 2 下，2 深度 2 + 1 + 1 = 4）', async () => {
    const { service } = stubService({ rows: CHAIN });
    const node = await service.update({ id: 4, name: 'C4', parentId: 2, version: 0 }, operator, IP);
    assert.equal(node.parentId, 2);
  });

  it('移动换了父级 → 落到目标同级末位（max+1）', async () => {
    const rows = [row(1, null), row(2, null), row(3, 2, 'A', 1), row(4, 2, 'B', 7), row(5, null, 'C', 1)];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured });
    await service.update({ id: 5, name: 'C', parentId: 2, version: 0 }, operator, IP);
    assert.equal(captured.update?.parentId, 2n);
    assert.equal(captured.update?.sortOrder, 8);
  });

  it('调用方硬塞 sortOrder 也写不进库：位置只归排序端点（2026-11-01）', async () => {

    const rows = [row(1, null), row(2, null), row(3, 2, 'A', 5), row(5, null, 'C', 1)];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured });
    await service.update(
      { id: 5, name: 'C', parentId: 2, sortOrder: 2, version: 0 } as unknown as CategoryUpdateDto,
      operator,
      IP,
    );

    assert.equal(captured.update?.sortOrder, 6);
  });

  it('换父到"序号已顶到上界"的同级 → 先整组归一，落 n+1（与新建同一 helper）', async () => {

    const rows = [
      row(1, null, '家电'),
      row(2, 1, 'A', CATEGORY_SORT_ORDER_MAX),
      row(3, 1, 'B', CATEGORY_SORT_ORDER_MAX + 5),
      row(4, null, 'C', 1),
    ];
    const captured: {
      update?: Record<string, unknown>;
      sortOrders: { id: bigint; sortOrder: number }[];
    } = { sortOrders: [] };
    const { service, logs, state } = stubService({ rows, captured });
    await service.update({ id: 4, name: 'C', parentId: 1, version: 0 }, operator, IP);
    assert.equal(state.ops.filter((o) => o.op === 'category.bulkSort').length, 1);
    assert.deepEqual(captured.sortOrders, [
      { id: 2n, sortOrder: 1 },
      { id: 3n, sortOrder: 2 },
    ]);
    assert.equal(captured.update?.sortOrder, 3);

    assert.equal((logs[0].detail as { renumbered?: number }).renumbered, 2);
  });

  it('只改名（父级未变）→ 不写 parentId/sortOrder，避免顺手挪位', async () => {
    const rows = [row(1, null), row(2, 1, 'A', 3)];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured });
    await service.update({ id: 2, name: 'A2', parentId: 1, version: 0 }, operator, IP);

    assert.deepEqual(captured.update, {
      name: 'A2',
      nameNorm: normalizeForDup('A2'),
      version: { increment: 1 },
    });
  });

  it('只改名 → 审计只记 nameFrom/nameTo，不碰 parentId/sortOrder', async () => {
    const rows = [row(1, null), row(2, 1, 'A', 3)];
    const logs: LogEntry[] = [];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured, logs });
    await service.update({ id: 2, name: 'A2', version: 0 }, operator, IP);
    assert.equal('parentId' in (captured.update as object), false);
    assert.deepEqual(logs[0].detail, { nameFrom: 'A', nameTo: 'A2' });
  });

  it('陈旧令牌且内容一个字没变 → 仍报 CATEGORY_VERSION_CONFLICT（P2-1：空改动不绕过乐观锁）', async () => {
    const rows = [row(1, null), row(2, 1, 'A', 3)];
    const logs: LogEntry[] = [];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured, logs });
    await assert.rejects(
      () => service.update({ id: 2, name: 'A', version: 99 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_VERSION_CONFLICT),
    );
    assert.equal(captured.update, undefined);
    assert.deepEqual(logs, []);
  });

  it('只带 parentId:null → 移到一级，data 写 parentId:null，审计 parentIdTo 为 null', async () => {
    const rows = [row(1, null), row(2, 1, 'A', 4), row(3, 1, 'B', 1)];
    const logs: LogEntry[] = [];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured, logs });
    await service.update({ id: 2, parentId: null, version: 0 }, operator, IP);
    assert.equal('name' in (captured.update as object), false);
    assert.equal((captured.update as { parentId?: unknown }).parentId, null);

    assert.deepEqual(logs[0].detail, {
      parentMoved: true,
      parentIdFrom: 1,
      parentIdTo: null,
      sortOrderFrom: 4,
      sortOrderTo: 2,
    });
  });

  it('换父级写审计带 from/to（含服务端自选的末位序号），便于复盘', async () => {
    const rows = [row(1, null), row(2, null), row(3, 2, 'A', 1)];
    const logs: LogEntry[] = [];
    const { service } = stubService({ rows, logs });
    await service.update({ id: 3, name: 'A', parentId: 1, version: 0 }, operator, IP);

    assert.deepEqual(logs[0].detail, {
      parentMoved: true,
      parentIdFrom: 2,
      parentIdTo: 1,

    });
  });

  it('移动落末位时审计记 sortOrderFrom/To（P3-2：否则看不出落在第几位）', async () => {
    const rows = [row(1, null), row(2, null), row(3, 2, 'A', 1), row(4, 1, 'X', 7)];
    const logs: LogEntry[] = [];
    const { service } = stubService({ rows, logs });
    await service.update({ id: 3, name: 'A', parentId: 1, version: 0 }, operator, IP);
    assert.deepEqual(logs[0].detail, {
      parentMoved: true,
      parentIdFrom: 2,
      parentIdTo: 1,
      sortOrderFrom: 1,
      sortOrderTo: 8,
    });
  });
});

describe('category 同级重名', () => {
  it('同父级大小写变体拒绝（PC / pc）', async () => {
    const rows = [row(1, null, 'PC')];
    const { service } = stubService({ rows });
    await assert.rejects(
      () => service.create({ name: 'pc', parentId: null }, operator, IP),
      isBizError(ERR.PRODUCT.NAME_DUPLICATED),
    );
  });

  it('归一后同名（带零宽字符）也拒绝', async () => {
    const rows = [row(1, null, '空调')];
    const { service } = stubService({ rows });
    await assert.rejects(
      () => service.create({ name: '空\u200b调', parentId: null }, operator, IP),
      isBizError(ERR.PRODUCT.NAME_DUPLICATED),
    );
  });

  it('异父同名放行', async () => {
    const rows = [row(1, null, '家电'), row(2, 1, '开关'), row(3, null, '五金')];
    const { service } = stubService({ rows });
    const node = await service.create({ name: '开关', parentId: 3 }, operator, IP);
    assert.equal(node.name, '开关');
  });

  it('改名撞到同级兄弟 → NAME_DUPLICATED，且整笔不落库（预检先于唯一索引拒绝）', async () => {
    const rows = [row(1, null, 'PC'), row(2, null, '打印机')];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured });
    await assert.rejects(
      () => service.update({ id: 2, name: 'pc', parentId: null, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.NAME_DUPLICATED, /同级下已存在同名分类/),
    );
    assert.equal(captured.update, undefined);
  });

  it('只改大小写/零宽形态的改名放行（excludeId 排除自身，否则自己撞自己）', async () => {
    const rows = [row(1, null, 'PC')];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured });
    const node = await service.update(
      { id: 1, name: 'pc', parentId: null, version: 0 },
      operator,
      IP,
    );
    assert.equal(node.name, 'pc');
    assert.equal(captured.update?.name, 'pc');
  });

  it('换父但不改名，撞到目标父级下归一重名 → NAME_DUPLICATED，且不落库', async () => {
    const rows = [
      row(1, null, '家电'),
      row(2, null, '五金'),
      row(3, 2, '开\u200b关'),
      row(4, 1, '开关'),
    ];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured });
    await assert.rejects(
      () => service.update({ id: 3, parentId: 1, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.NAME_DUPLICATED, /同级下已存在同名分类/),
    );
    assert.equal(captured.update, undefined);
  });
});

describe('category delete', () => {
  it('不存在 → CATEGORY_NOT_FOUND，不写审计（不再幂等成功）', async () => {
    const logs: LogEntry[] = [];
    const { service } = stubService({ rows: [], logs });
    await assert.rejects(
      () => service.delete({ id: 404, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_NOT_FOUND, /不存在或已被删除/),
    );
    assert.equal(logs.length, 0);
  });

  it('有子分类 → HAS_CHILDREN，文案带数量（用户要知道是一个还是十个）', async () => {
    const { service } = stubService({ rows: [row(1, null), row(2, 1), row(3, 1)] });
    await assert.rejects(
      () => service.delete({ id: 1, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_HAS_CHILDREN, /存在 2 个子分类/),
    );
  });

  it('被商品引用 → IN_USE，文案中性（不带引用数）并指向商品列表（含停用商品提示）', async () => {
    const { service } = stubService({ rows: [row(1, null, '家电')], referenced: true });
    await assert.rejects(
      () => service.delete({ id: 1, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.IN_USE, /已被商品引用.*隐藏停用商品/),
    );
  });

  it('删除未生效（count=0 但行仍在、版本未变）→ DATA_CONFLICT（不吞成 NOT_FOUND 或成功）', async () => {
    const { service } = stubService({ rows: [row(1, null)], deleteCount: 0 });
    await assert.rejects(
      () => service.delete({ id: 1, version: 0 }, operator, IP),
      isBizError(ERR.SYSTEM.DATA_CONFLICT, /删除未生效/),
    );
  });

  it('成功删除写审计：名字取删除前，一级分类标"（一级）"、detail 上级为 null', async () => {
    const logs: LogEntry[] = [];
    const { service } = stubService({ rows: [row(1, null, '家电')], logs });
    assert.deepEqual(await service.delete({ id: 1, version: 0 }, operator, IP), { success: true });
    assert.equal(logs.length, 1);
    assert.equal(logs[0].targetDesc, '分类 家电（一级）');
    assert.deepEqual(logs[0].detail, { parentId: null, parentName: null });
  });

  it('成功删除写审计：子级带上级名与 parentId（不同父级可同名，光有名字复盘不了）', async () => {
    const logs: LogEntry[] = [];
    const { service } = stubService({ rows: [row(1, null, '家电'), row(2, 1, '插座')], logs });
    assert.deepEqual(await service.delete({ id: 2, version: 0 }, operator, IP), { success: true });
    assert.equal(logs.length, 1);
    assert.equal(logs[0].targetDesc, '分类 插座（上级：家电）');
    assert.deepEqual(logs[0].detail, { parentId: 1, parentName: '家电' });
  });
});

describe('category delete 版本令牌（P2-1）', () => {
  it('版本陈旧 → VERSION_CONFLICT，既不删也不写审计', async () => {
    const logs: LogEntry[] = [];
    const { service, state } = stubService({ rows: [row(1, null, '家电', 1, 0)], logs });
    await assert.rejects(
      () => service.delete({ id: 1, version: 5 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_VERSION_CONFLICT, /已被他人修改，请刷新后重试/),
    );
    assert.equal(state.ops.some((o) => o.op === 'category.deleteMany'), false);
    assert.equal(logs.length, 0);
  });

  it('版本命中 → 正常删除并写审计（带令牌不改变删除语义）', async () => {
    const logs: LogEntry[] = [];
    const { service } = stubService({ rows: [row(1, null, '家电', 1, 0)], logs });
    assert.deepEqual(await service.delete({ id: 1, version: 0 }, operator, IP), { success: true });
    assert.equal(logs.length, 1);
  });

  it('版本先于子级判定：两者同时不满足时先报"已变"，不让用户白清一遍子级', async () => {
    const { service } = stubService({ rows: [row(1, null, '家电', 1, 2), row(2, 1)] });
    await assert.rejects(
      () => service.delete({ id: 1, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_VERSION_CONFLICT),
    );
  });

  it('行已不存在时不受版本影响：任何版本都报 NOT_FOUND，不伪造成功', async () => {
    const { service, state } = stubService({ rows: [] });
    await assert.rejects(
      () => service.delete({ id: 1, version: 999 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_NOT_FOUND),
    );
    assert.equal(state.ops.some((o) => o.op === 'category.deleteMany'), false);
  });
});

describe('category tree', () => {
  it('平铺返回且只取 5 个业务列（version 供编辑回传，不查 createdAt/updatedAt）', async () => {
    const captured: { treeSelect?: Record<string, unknown> } = {};
    const { service } = stubService({ rows: CHAIN, captured });
    const tree = await service.tree();
    assert.deepEqual(captured.treeSelect, {
      id: true,
      parentId: true,
      name: true,
      sortOrder: true,
      version: true,
    });
    assert.equal(tree.list.length, CHAIN.length);
    assert.equal(tree.list[0].parentId, null);
    assert.equal(tree.list[4].parentId, 4);
  });

  it('层级上限常量与前端/服务端同一来源', () => {
    assert.equal(CATEGORY_MAX_LEVEL, 5);
  });
});

describe('category delete 结构锁（P1-1）', () => {
  it('检查与删除全部发生在锁内（$executeRaw 之后）', async () => {
    const { service, state } = stubService({ rows: [row(1, null, '家电')] });
    assert.deepEqual(await service.delete({ id: 1, version: 0 }, operator, IP), { success: true });
    assert.equal(state.lockCalls, 1, '每次删除恰好取一次结构锁');
    const outside = state.ops.filter((o) => !o.locked).map((o) => o.op);
    assert.deepEqual(outside, [], `锁外执行了：${outside.join(',')}`);
  });

  it('不存在 → 只为存在性判定取一次锁，不查子级/商品、不执行删除', async () => {
    const { service, state } = stubService({ rows: [] });
    await assert.rejects(
      () => service.delete({ id: 404, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_NOT_FOUND),
    );
    assert.equal(state.lockCalls, 1);
    assert.deepEqual(
      state.ops.map((o) => o.op),
      ['category.findUnique'],
    );
  });

  it('并发建子分类（锁内可见子级）→ HAS_CHILDREN，不再落到 FK 的"有商品"文案', async () => {
    const { service, state } = stubService({
      rows: [row(1, null, '五金'), row(2, 1, '螺丝')],
    });
    await assert.rejects(
      () => service.delete({ id: 1, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_HAS_CHILDREN),
    );

    assert.equal(state.ops.some((o) => o.op === 'product.findFirst'), false);
    assert.equal(state.ops.some((o) => o.op === 'category.deleteMany'), false);
  });

  it('并发商品引用撞 FK → IN_USE「删除瞬间有商品挂上了该分类」', async () => {
    const { service } = stubService({
      rows: [row(1, null, '家电')],
      deleteThrows: prismaError('P2003'),
    });
    await assert.rejects(
      () => service.delete({ id: 1, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.IN_USE, /删除瞬间有商品挂上了该分类/),
    );
  });

  it('被商品引用被拒时不再数引用数：只 findFirst，文案中性', async () => {
    const { service, state } = stubService({
      rows: [row(1, null, '家电')],
      referenced: true,
    });
    await assert.rejects(
      () => service.delete({ id: 1, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.IN_USE, /已被商品引用/),
    );
    assert.equal(state.ops.filter((o) => o.op === 'product.count').length, 0);
  });
});

describe('category sort 结构锁（P1-2）', () => {
  it('排序全程在锁内：按提交顺序重写 1..n（一级）', async () => {
    const rows = [row(1, null, 'A'), row(2, null, 'B'), row(3, null, 'C')];
    const captured: { sortOrders?: { id: bigint; sortOrder: number }[] } = { sortOrders: [] };
    const { service, state } = stubService({ rows, captured });
    await service.sort({ parentId: null, ids: [3, 1, 2] }, operator, IP);
    assert.equal(state.lockCalls, 1);
    const outside = state.ops.filter((o) => !o.locked).map((o) => o.op);
    assert.deepEqual(outside, [], `锁外执行了：${outside.join(',')}`);
    assert.deepEqual(captured.sortOrders, [
      { id: 3n, sortOrder: 1 },
      { id: 1n, sortOrder: 2 },
      { id: 2n, sortOrder: 3 },
    ]);
  });

  it('整组重写是一条语句：只写 sort_order、不涨 version，参数按 (id, ord) 交替', async () => {
    const rows = [row(1, null, 'A'), row(2, null, 'B'), row(3, null, 'C')];
    const captured: { sortParams?: unknown[]; sortSql?: string } = {};
    const { service, state } = stubService({ rows, captured });
    await service.sort({ parentId: null, ids: [3, 1, 2] }, operator, IP);

    assert.equal(state.ops.filter((o) => o.op === 'category.bulkSort').length, 1);
    assert.equal(state.ops.find((o) => o.op === 'category.bulkSort')?.locked, true);

    assert.match(
      String(captured.sortSql),
      /^UPDATE "categories" AS c SET "sort_order" = v\.ord FROM \(VALUES/,
    );

    assert.equal(String(captured.sortSql).includes('"version"'), false);

    assert.match(
      String(captured.sortSql),
      /WHERE c\."id" = v\.id AND c\."parent_id" IS NOT DISTINCT FROM \?::bigint$/,
    );
    assert.deepEqual(captured.sortParams, [3n, 1, 1n, 2, 2n, 3, null]);
  });

  it('二级排序把父级 id 一起下传谓词（null 与具体 id 都走同一句）', async () => {
    const rows = [row(1, null, 'A'), row(2, 1, 'A1', 1), row(3, 1, 'A2', 2)];
    const captured: { sortParams?: unknown[]; sortSql?: string } = {};
    const { service } = stubService({ rows, captured });
    await service.sort({ parentId: 1, ids: [2, 3] }, operator, IP);
    assert.deepEqual(captured.sortParams, [2n, 1, 3n, 2, 1n]);
    assert.match(String(captured.sortSql), /IS NOT DISTINCT FROM \?::bigint$/);
  });

  it('空 ids 不会落到 Prisma.join([])（那会抛 TypeError → 500）', async () => {

    const rows = [row(1, null, 'A')];
    const { service, state } = stubService({ rows });
    await assert.rejects(
      () => service.sort({ parentId: 1, ids: [] }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED, /排序列表不能为空/),
    );
    assert.equal(state.ops.filter((o) => o.op === 'category.bulkSort').length, 0);
  });

  it('写影响行数少于提交数（绕过结构锁直改表）→ 整单回滚，不写半套序号', async () => {
    const rows = [row(1, null), row(2, null), row(3, null)];
    const { service } = stubService({ rows, bulkAffected: 2 });
    await assert.rejects(
      () => service.sort({ parentId: null, ids: [3, 1, 2] }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED, /分类结构已变化/),
    );
  });

  it('二级分类排序走同一把锁（parentId 非 null，与新建的 max+1 口径对齐）', async () => {
    const rows = [row(1, null, 'A'), row(2, 1, 'A1', 1), row(3, 1, 'A2', 2)];
    const captured: { sortOrders?: { id: bigint; sortOrder: number }[] } = { sortOrders: [] };
    const { service, state } = stubService({ rows, captured });
    await service.sort({ parentId: 1, ids: [3, 2] }, operator, IP);
    assert.equal(state.lockCalls, 1);
    assert.deepEqual(captured.sortOrders, [
      { id: 3n, sortOrder: 1 },
      { id: 2n, sortOrder: 2 },
    ]);
  });

  it('少发一个同级（前端视图过期）→ 结构已变化，且一个 sortOrder 都不写', async () => {
    const rows = [row(1, null), row(2, null), row(3, null)];
    const captured: { sortOrders?: { id: bigint; sortOrder: number }[] } = { sortOrders: [] };
    const { service } = stubService({ rows, captured });
    await assert.rejects(
      () => service.sort({ parentId: null, ids: [1, 2] }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED, /分类结构已变化/),
    );
    assert.equal(captured.sortOrders?.length, 0);
  });

  it('混入异父级的 id → 单独文案（调用方拼错，不是视图过期）', async () => {
    const rows = [row(1, null), row(2, null), row(3, 1)];
    const captured: { sortOrders?: { id: bigint; sortOrder: number }[] } = { sortOrders: [] };
    const { service } = stubService({ rows, captured });
    await assert.rejects(
      () => service.sort({ parentId: null, ids: [1, 3] }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED, /排序列表包含其他上级的分类/),
    );
    assert.equal(captured.sortOrders?.length, 0);
  });

  it('事务内撞 P2025（分类被并发删除）→ 统一翻译成"刷新后重试"', async () => {
    const rows = [row(1, null), row(2, null)];
    const { service } = stubService({ rows, updateThrows: prismaError('P2025') });
    await assert.rejects(
      () => service.sort({ parentId: null, ids: [2, 1] }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_STRUCTURE_CHANGED, /分类结构已变化/),
    );
  });

  it('审计可复盘（一级）：targetId 为 null，detail 带每项 id 与名字', async () => {
    const rows = [row(1, null, 'A'), row(2, null, 'B'), row(3, null, 'C')];
    const { service, logs } = stubService({ rows });
    await service.sort({ parentId: null, ids: [3, 1, 2] }, operator, IP);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].action, LOG_ACTIONS.CATEGORY_SORT);
    assert.equal(logs[0].targetId, null);
    assert.equal(logs[0].targetDesc, '一级分类排序（3 项）');
    assert.deepEqual(logs[0].detail, {
      parentId: null,
      parentName: null,
      items: [
        { id: 3, name: 'C' },
        { id: 1, name: 'A' },
        { id: 2, name: 'B' },
      ],
    });
  });

  it('审计可复盘（二级）：targetDesc 带上级名，行删后仍能看出排的是哪一组', async () => {
    const rows = [row(1, null, '家电'), row(2, 1, '插座', 1), row(3, 1, '开关', 2)];
    const { service, logs } = stubService({ rows });
    await service.sort({ parentId: 1, ids: [3, 2] }, operator, IP);
    assert.equal(logs[0].targetId, 1n);
    assert.equal(logs[0].targetDesc, '分类排序（家电，2 项）');
    assert.deepEqual((logs[0].detail as { parentName: string }).parentName, '家电');
    assert.deepEqual((logs[0].detail as { items: unknown }).items, [
      { id: 3, name: '开关' },
      { id: 2, name: '插座' },
    ]);
  });
});

describe('category update 结构锁与乐观锁（P2-1/P3-4）', () => {
  it('检查与写入全部发生在结构锁之后（锁顺序是 CAS 与 max+1 的前提）', async () => {
    const { service, state } = stubService({ rows: CHAIN });
    await service.update({ id: 4, name: 'C4x', parentId: 3, version: 0 }, operator, IP);
    assert.equal(state.lockCalls, 1);
    assert.deepEqual(state.ops.slice(0, 2), [
      { op: 'category.count', locked: true },
      { op: 'category.findMany', locked: true },
    ]);
    const outside = state.ops.filter((o) => !o.locked).map((o) => o.op);
    assert.deepEqual(outside, [], `锁外执行了：${outside.join(',')}`);
  });

  it('version 陈旧 → CATEGORY_VERSION_CONFLICT，不落库、不写审计（P2-1 的本体）', async () => {

    const rows = [row(1, null, '插座面板', 1, 3)];
    const logs: LogEntry[] = [];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, logs, captured });
    await assert.rejects(
      () => service.update({ id: 1, name: '插座', parentId: null, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_VERSION_CONFLICT, /已被他人修改，请刷新后重试/),
    );
    assert.equal(captured.update, undefined, '旧快照不得覆盖库里的新名字');
    assert.equal(logs.length, 0);
  });

  it('version 命中 → 写入带 version 自增，返回节点的 version+1', async () => {
    const rows = [row(1, null, '插座', 1, 3)];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured });
    const node = await service.update(
      { id: 1, name: '插座面板', parentId: null, version: 3 },
      operator,
      IP,
    );
    assert.deepEqual(captured.update, {
      name: '插座面板',
      nameNorm: normalizeForDup('插座面板'),
      version: { increment: 1 },
    });
    assert.equal(node.version, 4);
  });

  it('无变化（同名同父）→ 不落库、不写审计（P3-5）', async () => {
    const rows = [row(1, null), row(2, 1, 'A', 3)];
    const logs: LogEntry[] = [];
    const captured: { update?: Record<string, unknown> } = {};
    const { service, state } = stubService({ rows, logs, captured });
    const node = await service.update(
      { id: 2, name: 'A', parentId: 1, version: 0 },
      operator,
      IP,
    );
    assert.equal(captured.update, undefined);
    assert.equal(logs.length, 0);
    assert.equal(
      state.ops.some((o) => o.op === 'category.updateManyAndReturn'),
      false,
    );

    assert.deepEqual(node, { id: 2, parentId: 1, name: 'A', sortOrder: 3, version: 0 });
  });

  it('旧调用方带 sortOrder 也不再算变更：同名同父仍走 no-op（2026-11-01）', async () => {

    const rows = [row(2, 1, 'A', 3)];
    const captured: { update?: Record<string, unknown> } = {};
    const { service, state } = stubService({ rows, captured });
    await service.update(
      { id: 2, name: 'A', parentId: 1, sortOrder: 3, version: 0 } as unknown as CategoryUpdateDto,
      operator,
      IP,
    );
    assert.equal(captured.update, undefined);
    assert.equal(state.ops.some((o) => o.op === 'category.updateManyAndReturn'), false);
  });

  it('换父时目标父级不存在 → CATEGORY_NOT_FOUND（此前零覆盖）', async () => {
    const rows = [row(1, null), row(2, 1, 'A')];
    const { service } = stubService({ rows });
    await assert.rejects(
      () => service.update({ id: 2, name: 'A', parentId: 404, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_NOT_FOUND, /上级分类不存在/),
    );
  });

  it('分类不存在 → CATEGORY_NOT_FOUND（版本比对之前先判存在性）', async () => {
    const { service } = stubService({ rows: [] });
    await assert.rejects(
      () => service.update({ id: 404, name: 'X', parentId: null, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_NOT_FOUND, /分类不存在或已被删除/),
    );
  });

  it('DB 唯一索引兜底（P2002）→ NAME_DUPLICATED，不裸抛 500', async () => {
    const { service } = stubService({ rows: CHAIN, updateThrows: prismaError('P2002') });
    await assert.rejects(
      () => service.update({ id: 4, name: 'C4x', parentId: 3, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.NAME_DUPLICATED, /同级下已存在同名分类/),
    );
  });

  it('目标上级被并发删除（P2003）→ CATEGORY_NOT_FOUND，不裸抛 500', async () => {
    const { service } = stubService({ rows: CHAIN, updateThrows: prismaError('P2003') });
    await assert.rejects(
      () => service.update({ id: 4, name: 'C4x', parentId: 3, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_NOT_FOUND, /上级分类不存在/),
    );
  });

  it('行在锁内之后被删（P2025）→ CATEGORY_NOT_FOUND，不裸抛 500', async () => {
    const { service } = stubService({ rows: CHAIN, updateThrows: prismaError('P2025') });
    await assert.rejects(
      () => service.update({ id: 4, name: 'C4x', parentId: 3, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_NOT_FOUND, /分类不存在或已被删除/),
    );
  });
});

describe('withStructureLock 事务预算（P2-2）', () => {
  it('显式声明 timeout/maxWait：等锁时间计入 timeout，不能吃框架默认 5s/2s', async () => {
    const captured: { txOptions?: unknown; lockTimeout?: unknown } = {};
    const { service } = stubService({ rows: [row(1, null, '家电')], captured });
    await service.delete({ id: 1, version: 0 }, operator, IP);

    assert.deepEqual(captured.txOptions, { timeout: 10_000, maxWait: 3_000 });
  });

  it('事务内先设等锁上限 5s：抢不到锁就让路，不陪跑到事务过期', async () => {
    const captured: { txOptions?: unknown; lockTimeout?: unknown } = {};
    const { service, state } = stubService({ rows: [row(1, null, '家电')], captured });
    await service.delete({ id: 1, version: 0 }, operator, IP);

    assert.equal(captured.lockTimeout, '5s');
    assert.equal(state.lockCalls, 1);
  });

  it('四个结构写共用同一份预算（新建也走 withStructureLock，不各自为政）', async () => {
    const captured: { txOptions?: unknown } = {};
    const { service } = stubService({ rows: [row(1, null, '家电')], captured });
    await service.create({ name: '插座', parentId: 1, sortOrder: 1 }, operator, IP);
    assert.deepEqual(captured.txOptions, { timeout: 10_000, maxWait: 3_000 });
  });
});

describe('category loadRows 容量与序号上界（P2-1/P2-2/P3-4/P3-5）', () => {
  it('新建只读一次全表：判定所需行一次取全，不逐层查', async () => {
    const { service, state } = stubService({ rows: CHAIN });
    await service.create({ name: '插座', parentId: 4 }, operator, IP);
    assert.equal(state.ops.filter((o) => o.op === 'category.findMany').length, 1);
  });

  it('移动分类也只读一次全表（换父 + 防环 + 深度 + 重名共用同一份快照）', async () => {
    const { service, state } = stubService({ rows: CHAIN });
    await service.update({ id: 4, name: 'C4', parentId: 2, version: 0 }, operator, IP);
    assert.equal(state.ops.filter((o) => o.op === 'category.findMany').length, 1);
  });

  it('同级序号顶到契约上界：整组归一成 1..n，新建落到 n+1', async () => {
    const captured: {
      create?: Record<string, unknown>;
      sortOrders: { id: bigint; sortOrder: number }[];
    } = { sortOrders: [] };
    const { service, logs, state } = stubService({
      rows: [
        row(1, null, '家电'),
        row(2, 1, 'A', CATEGORY_SORT_ORDER_MAX),
        row(3, 1, 'B', CATEGORY_SORT_ORDER_MAX + 5),
      ],
      captured,
    });
    const node = await service.create({ name: '新分路', parentId: 1 }, operator, IP);

    const bulk = state.ops.filter((o) => o.op === 'category.bulkSort');
    assert.equal(bulk.length, 1);
    assert.equal(bulk[0].locked, true);
    assert.deepEqual(captured.sortOrders, [
      { id: 2n, sortOrder: 1 },
      { id: 3n, sortOrder: 2 },
    ]);
    assert.equal(captured.create?.sortOrder, 3);
    assert.equal(node.sortOrder, 3);

    assert.equal((logs[0].detail as { renumbered?: number }).renumbered, 2);
  });

  it('序号没顶到上界时不动同级（归一只在必要时发生）', async () => {
    const captured: { sortOrders?: { id: bigint; sortOrder: number }[] } = {};
    const { service, state } = stubService({
      rows: [row(1, null, '家电'), row(2, 1, 'A', 7)],
      captured,
    });
    const node = await service.create({ name: 'B', parentId: 1 }, operator, IP);
    assert.equal(state.ops.filter((o) => o.op === 'category.bulkSort').length, 0);
    assert.equal(captured.sortOrders, undefined);
    assert.equal(node.sortOrder, 8);
  });

  it('全表行数超容量契约时告警一次，且不拦截业务', async () => {

    const huge = Array.from({ length: 2001 }, (_, i) => row(i + 1, null, `N${i + 1}`));
    const calls: { msg: string; ctx?: unknown }[] = [];
    const originalWarn = logger.warn;
    logger.warn = ((msg: string, ctx?: unknown) => {
      calls.push({ msg, ctx });
    }) as typeof logger.warn;
    try {
      const { service } = stubService({ rows: huge });
      const node = await service.create({ name: '溢出', parentId: null }, operator, IP);

      assert.equal(node.sortOrder, 2002);
      await service.create({ name: '溢出2', parentId: null }, operator, IP);
    } finally {
      logger.warn = originalWarn;
    }

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].ctx, { rows: 2001, threshold: 2000 });
  });

  it('全表行数超过硬上限 → 拒绝新增/移动（CATEGORY_CAPACITY_EXCEEDED）', async () => {
    const huge = Array.from({ length: 5001 }, (_, i) => row(i + 1, null, `N${i + 1}`));
    const { service } = stubService({ rows: huge });
    await assert.rejects(
      () => service.create({ name: '溢出', parentId: null }, operator, IP),
      (e: unknown) => (e as { bizCode?: string }).bizCode === ERR.PRODUCT.CATEGORY_CAPACITY_EXCEEDED,
    );
  });
});
