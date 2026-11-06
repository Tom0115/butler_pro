import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORY_MAX_LEVEL, CATEGORY_SORT_ORDER_MAX, ERR, LOG_ACTIONS, type CategoryUpdateDto } from '@butler/api-contracts';
import { MasterDataCategoryService } from './master-data-category.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { OperationLogService } from '../../system/operation-log.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { logger } from '../../../common/logger';
import { Prisma } from '../../../generated/prisma-client/client.js';

/**
 * 分类服务单测（桩式，不连库）：全仓唯一带「成环 / 深度封顶 / 祖先链」的模块，
 * 这几条不变量靠 GUI 手点验不出来（要造 5 级链、要并发反向移动）。
 *
 * 十一个不变量：
 * 1. 建档深度封顶：第 6 级拒、第 5 级过；
 * 2. 移动深度封顶：移动后最深链 > 5 拒（按"目标父级深度 + 1 + 自身子树深度"算）；
 * 3. 防环：移动到自身或自己的子孙下一律 CATEGORY_CYCLE（不是 LEVEL_EXCEEDED）；
 * 4. 同级重名：忽略大小写与不可见字符归一（"PC"/"pc"）；异父同名放行；改名撞兄弟由预检拒、
 *    只改大小写形态的改名放行（excludeId 排除自身，否则归一后自己撞自己）；
 * 5. 换父级时落到目标同级末位（max+1，序号顶到上界则先整组归一——与新建共用
 *    nextSiblingSortOrder），不换父级不写 sortOrder；编辑不收 sortOrder
 *    （2026-11-01：位置只归排序端点，见契约 CategoryUpdateSchema 的 omit）；
 * 6. 删除：有子级 → HAS_CHILDREN；被商品引用 → IN_USE 且文案带引用数；
 *    不存在 / 并发已删 → NOT_FOUND 且不写审计（2026-11-04 与 api.md/单位口径对齐，品牌 success 是历史例外）；
 * 7. 结构锁协议（P1-1/P1-2，2026-10-30）：删除、排序、新建的**全部**检查/写入都发生在
 *    `pg_advisory_xact_lock` 之后（此前删除全在锁外、排序连事务外的锁都没有）；
 *    新建这条尤其重要——锁若晚于 loadRows，同级 max+1 与重名预检都会读到旧快照；
 * 8. 锁内之后 FK 只剩"商品并发引用"一种来源，删除撞 FK 的文案才成立。
 * 9. 建档审计可复盘：targetDesc 区分一级/子级，detail 记 parentId + parentName
 *    （父级改名的场景只能靠 id 定位，名字会失效）。
 * 10. 编辑（2026-10-30，P2-1/P3-4/P3-5）：version 在锁内比对（陈旧即拒，不静默覆盖）；
 *    写入走 `updateManyAndReturn`（where 带 version，data 里 version 自增）；
 *    无变化（name/parentId 都没动）不落库、不写审计；审计记 nameFrom/To、
 *    换父的 from/to 与服务端自选的 sortOrderFrom/To。
 * 11. 排序（2026-10-30，P2-1/P3-4/P3-5；2026-11-01 收敛）：锁内用**一条**
 *    `UPDATE ... FROM (VALUES ...)` 整组重写 sortOrder（逐行往返在 1000 项时 1.6s 且全程握锁），
 *    只写 sort_order、**不涨 version**——位置是组内相对顺序不进行级乐观锁，旧快照写不回去
 *    是因为 update 已不收 sortOrder（两条成对，单改一边即错）；三种"结构已变化"
 *    改用 CATEGORY_STRUCTURE_CHANGED 分开报（此前一律复用 CATEGORY_NOT_FOUND，
 *    日志把"视图过期"计成"分类不存在"）；审计记上级名与每项 {id,name}——行删了就再
 *    也还原不出操作对象（坑 134）。
 * 12. 删除（2026-10-30，P2-1/P3-3/P3-4；2026-11-01 version 改必填）：锁内先比版本、再报子级/引用——版本
 *    不符说明"你删的不是你看到的那一行"，该刷新而不是先去清子级；分类五个结构写全序列化
 *    在同一把锁内，比版本与删除之间无窗口，所以不做品牌那种 CAS WHERE + 事后区分。
 *    子级文案带数量，被引用文案点名"停用商品需取消勾选隐藏"（否则用户按分类筛到空表）。
 */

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

/** 1←2←3←4←5：1 为一级，5 为五级（depth(5) = 5） */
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
  /** 覆盖排序整组写的"影响行数"，用来造「写影响行数 < 提交数」的分支 */
  bulkAffected?: number;
  logs?: LogEntry[];
  captured?: {
    create?: Record<string, unknown>;
    update?: Record<string, unknown>;
    treeSelect?: Record<string, unknown>;
    sortOrders?: { id: bigint; sortOrder: number }[];
    /** 排序整组写的绑定参数（id, ord 交替，断言"只写两列 + version 自增"用） */
    sortParams?: unknown[];
    /** 排序整组写的 SQL 文本（断言是单条 UPDATE ... FROM (VALUES ...)，不是逐行 update） */
    sortSql?: string;
    /** $transaction 的第二参数（事务预算）：断言"排队+干活"的预算不再吃框架默认 5s */
    txOptions?: unknown;
    /** set_config('lock_timeout', ?) 的取值：断言等锁上限真的被设上 */
    lockTimeout?: unknown;
  };
}) {
  const rows = opts.rows ?? [];
  const logs = opts.logs ?? [];
  // 结构锁取证：$executeRaw 只应由 withStructureLock 调用（每次结构写恰好一次），
  // 且锁内操作必须发生在它之后——用来断言"检查与写入不再各自为政"（P1-1/P1-2）。
  const state = { lockCalls: 0, locked: false, ops: [] as { op: string; locked: boolean }[] };
  const mark = (op: string) => {
    state.ops.push({ op, locked: state.locked });
  };
  const prisma = {
    // 第二参数是事务预算（timeout/maxWait）：桩只如实记录，不改语义
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>, options?: unknown): Promise<T> => {
      if (opts.captured) opts.captured.txOptions = options;
      return fn(prisma);
    },
    // 结构写走三条 $executeRaw：开头等锁上限（set_config）、取咨询锁（tagged template 形态）、
    // 结尾整组重写（Prisma.sql 形态）。桩同时兼容两种入参，按 SQL 文本区分，不解析语句。
    $executeRaw: async (first: unknown, ...rest: unknown[]) => {
      const isTemplate = Array.isArray(first);
      const sql = isTemplate
        ? (first as string[]).join('?')
        : ((first as { sql?: string })?.sql ?? '');
      // set_config('lock_timeout', ...) 是锁获取的一部分，不算数据操作：不进 ops，
      // 否则所有"锁外执行了 X"的断言都会把它当违规（它本来就发生在取锁之前）。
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
        // 复刻 select 里的 parent 关联：删除审计要记上级名（不同父级可同名，光有名字复盘不了）
        const parent =
          hit.parentId == null ? null : (rows.find((r) => r.id === hit.parentId) ?? null);
        return { ...hit, parent: parent ? { name: parent.name } : null };
      },
      count: async (args?: { where?: { parentId?: bigint | null } }) => {
        mark('category.count');
        return rows.filter((r) => r.parentId === (args?.where?.parentId ?? null)).length;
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
      // 编辑走的「写+返」（乐观锁 CAS）：where 带 version、命中才返回行、version 自增。
      // 桩里按真库语义实现——where.version 不匹配就返回空数组，让"并发冲突"这条分支可测。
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
        // 故意不回写 rows：CHAIN 是模块级共享夹具，桩里改它会串味到后面的用例
        // （表现为后续 update 莫名报"版本冲突"）。需要"写后可见"的用例自己造独立 rows。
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
    // 4 的子级已有 5（sortOrder = 5），新建落到 6
    assert.equal(captured.create?.sortOrder, 6);
  });

  it('父级不存在 → CATEGORY_NOT_FOUND', async () => {
    const { service } = stubService({ rows: CHAIN });
    await assert.rejects(
      () => service.create({ name: '插座', parentId: 404 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_NOT_FOUND),
    );
  });

  // 下面三条是 2026-10-30 复审补的守卫：锁顺序、DB 侧映射、显式 sortOrder 的
  // `??`/`||` 分界——它们任一被改动都不影响业务"看起来能跑"，只影响并发正确性。
  it('读取与写入全部发生在结构锁之后（锁顺序是正确性前提，不是装饰）', async () => {
    const { service, state } = stubService({ rows: CHAIN });
    await service.create({ name: '插座', parentId: 4 }, operator, IP);
    assert.equal(state.lockCalls, 1);
    assert.deepEqual(state.ops[0], { op: 'category.findMany', locked: true });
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
    // sortOrder 也留证（P5）：复盘"这条为什么排在那儿"时缺的就是这一格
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
    // 用独立支线（6←7）避开防环：CHAIN 里的 4/5 是 2 的子孙，拿它们当目标父级会先命中 CYCLE
    const rows = [...CHAIN, row(6, null), row(7, 6)];
    const { service } = stubService({ rows });
    await assert.rejects(
      () => service.update({ id: 6, name: 'C6', parentId: 5, version: 0 }, operator, IP),
      // 文案带"将到第 7 级"：只说"过深"，用户不知道该少走几层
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
    // 契约 CategoryUpdateSchema 已 omit 该键，这里用 as 模拟"绕过类型的旧调用方"：
    // 服务端即使收到也不能用它——否则旧弹窗一次保存就能把整组顺序打回旧值
    const rows = [row(1, null), row(2, null), row(3, 2, 'A', 5), row(5, null, 'C', 1)];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured });
    await service.update(
      { id: 5, name: 'C', parentId: 2, sortOrder: 2, version: 0 } as unknown as CategoryUpdateDto,
      operator,
      IP,
    );
    // 换父仍落末位（同级 max 5 + 1），而不是调用方给的 2
    assert.equal(captured.update?.sortOrder, 6);
  });

  it('换父到"序号已顶到上界"的同级 → 先整组归一，落 n+1（与新建同一 helper）', async () => {
    // 只归一新建、换父直接 max+1 是此前的不对称：换父会成为唯一能写出契约外序号的路径
    // （CategoryNodeSchema.sortOrder 有上界，检测环境逐响应 parse → 客户端当场报契约漂移）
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
    // 审计留痕：兄弟的序号一起变了，日志要能解释"是谁触发的"
    assert.equal((logs[0].detail as { renumbered?: number }).renumbered, 2);
  });

  it('只改名（父级未变）→ 不写 parentId/sortOrder，避免顺手挪位', async () => {
    const rows = [row(1, null), row(2, 1, 'A', 3)];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured });
    await service.update({ id: 2, name: 'A2', parentId: 1, version: 0 }, operator, IP);
    // data 里必须带 version 自增：CAS 命中一次就把别人的旧快照顶掉（这是乐观锁的本体）
    assert.deepEqual(captured.update, { name: 'A2', version: { increment: 1 } });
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

  it('陈旧令牌但内容一个字没变 → 回当前行成功，不写库/不涨版本/不写审计', async () => {
    const rows = [row(1, null), row(2, 1, 'A', 3)];
    const logs: LogEntry[] = [];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured, logs });
    const node = await service.update({ id: 2, name: 'A', version: 99 }, operator, IP);
    assert.equal(captured.update, undefined);
    assert.deepEqual(logs, []);
    assert.equal(node.id, 2);
    assert.equal(node.name, 'A');
  });

  it('只带 parentId:null → 移到一级，data 写 parentId:null，审计 parentIdTo 为 null', async () => {
    const rows = [row(1, null), row(2, 1, 'A', 4), row(3, 1, 'B', 1)];
    const logs: LogEntry[] = [];
    const captured: { update?: Record<string, unknown> } = {};
    const { service } = stubService({ rows, captured, logs });
    await service.update({ id: 2, parentId: null, version: 0 }, operator, IP);
    assert.equal('name' in (captured.update as object), false);
    assert.equal((captured.update as { parentId?: unknown }).parentId, null);
    // 落新同级末位：一级只有 id1（sortOrder 1），故 4 → 2；序号变化也要留证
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
    // 2026-11-06 起审计只记真变维度：name 没变就不写 nameFrom/nameTo（旧的"改前=改后"是噪声）
    assert.deepEqual(logs[0].detail, {
      parentMoved: true,
      parentIdFrom: 2,
      parentIdTo: 1,
      // 目标同级为空 → max+1 = 1；与旧 sortOrder 相同则不记（避免字段抖动）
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

  // 预检在 update 侧的主路径（此前只测了 create 侧与 P2002 兜底）：改名撞兄弟由预检拒绝，
  // 而"只改大小写形态"的改名必须能过——归一键下它与自己相同，靠 excludeId 排除自身。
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

  it('并发窗口内已被删（count=0）→ CATEGORY_NOT_FOUND（防御分支不吞成成功）', async () => {
    const { service } = stubService({ rows: [row(1, null)], deleteCount: 0 });
    await assert.rejects(
      () => service.delete({ id: 1, version: 0 }, operator, IP),
      isBizError(ERR.PRODUCT.CATEGORY_NOT_FOUND, /不存在或已被删除/),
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
    // 命中即停：有子级时不必再查商品，更不该走到删除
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
    // 一条语句（不是 N 次往返）：逐行 update 在 1000 项时要 1.6s 且一直握着结构锁
    assert.equal(state.ops.filter((o) => o.op === 'category.bulkSort').length, 1);
    assert.equal(state.ops.find((o) => o.op === 'category.bulkSort')?.locked, true);
    // 只写一列：多带一列（比如顺手写 parentId）就等于排序能越权移动
    assert.match(
      String(captured.sortSql),
      /^UPDATE "categories" AS c SET "sort_order" = v\.ord FROM \(VALUES/,
    );
    // 不碰 version（2026-11-01）：位置是组内相对顺序，不进行级乐观锁。
    // 旧快照打不回旧顺序靠的是另一头——update 已不收 sortOrder，这里再涨令牌只会制造误报
    assert.equal(String(captured.sortSql).includes('"version"'), false);
    // 谓词里必须带父级（2026-10-31）：只按 id 匹配时，某行被绕过锁的直改表挪走后仍会被
    // 重写，另一组序号被覆盖出重号，而 affected 断言依然成立——那它就白写了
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
    // 该上级下确实没有子分类：齐全性 0 === 0 通过，随后 helper 自己的非空断言才是最后一道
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
    assert.deepEqual(state.ops[0], { op: 'category.findMany', locked: true });
    const outside = state.ops.filter((o) => !o.locked).map((o) => o.op);
    assert.deepEqual(outside, [], `锁外执行了：${outside.join(',')}`);
  });

  it('version 陈旧 → CATEGORY_VERSION_CONFLICT，不落库、不写审计（P2-1 的本体）', async () => {
    // 场景：A 已把该行改到 version=3，B 的弹窗手上还是 0（旧快照，name 也是旧的）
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
    // 原样返回（version 不动）：重复确认不该让别人的弹窗失效
    assert.deepEqual(node, { id: 2, parentId: 1, name: 'A', sortOrder: 3, version: 0 });
  });

  it('旧调用方带 sortOrder 也不再算变更：同名同父仍走 no-op（2026-11-01）', async () => {
    // 此前判据里含 sortOrder，同值也会照写一次 UPDATE + 审计；现在位置不进 update，
    // 带了这个键也只被忽略（契约层已 strip，这里模拟绕过类型的调用方）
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
    // 预算是一条设计决定：5s 默认值在锁竞争下会先于业务失败；10s 仍小于 statement_timeout 30s，
    // 保证超时由 Prisma 抛 P2028（已翻成"操作繁忙"）而不是 PG 直接断连接。
    assert.deepEqual(captured.txOptions, { timeout: 10_000, maxWait: 3_000 });
  });

  it('事务内先设等锁上限 5s：抢不到锁就让路，不陪跑到事务过期', async () => {
    const captured: { txOptions?: unknown; lockTimeout?: unknown } = {};
    const { service, state } = stubService({ rows: [row(1, null, '家电')], captured });
    await service.delete({ id: 1, version: 0 }, operator, IP);
    // set_config(..., true) 的 true 是"只对本事务生效"：连接复用时不会把 5s 带给别人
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

// 全表快照的两条护栏（P2-1/P2-2/P3-4/P3-5），针对 loadRows 这条"一次读全表"的设计：
// ① 「每次结构写只读一次全表」是它的前提：改成逐层 findUnique 或按需拼接，移动一次分类
//    就从 1 次往返变成 6~11 次，而且全部发生在结构锁内（别人的排队时间直接变长）。
// ② 缺省序号取「同级 max+1」绕过了契约对**显式** sortOrder 的上界，兄弟序号一旦顶到
//    CATEGORY_SORT_ORDER_MAX 就会写出契约外的值，再往上（int4 上限）就是 P2020 → 500，
//    且此后每次新建都 500（脏序号一直停在 max 之外那一格）。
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
    // 归一是一句 SQL（与拖拽排序同一写法），且必须在锁内
    const bulk = state.ops.filter((o) => o.op === 'category.bulkSort');
    assert.equal(bulk.length, 1);
    assert.equal(bulk[0].locked, true);
    assert.deepEqual(captured.sortOrders, [
      { id: 2n, sortOrder: 1 },
      { id: 3n, sortOrder: 2 },
    ]);
    assert.equal(captured.create?.sortOrder, 3);
    assert.equal(node.sortOrder, 3);
    // 审计留痕：兄弟的 sortOrder 一起变了，日志得能解释"是谁触发的"（version 不动）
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
    // 阈值与 service 里的 CATEGORY_ROWS_WARN 对齐（2000）；这里直接造 2001 行
    const huge = Array.from({ length: 2001 }, (_, i) => row(i + 1, null, `N${i + 1}`));
    const calls: { msg: string; ctx?: unknown }[] = [];
    const originalWarn = logger.warn;
    logger.warn = ((msg: string, ctx?: unknown) => {
      calls.push({ msg, ctx });
    }) as typeof logger.warn;
    try {
      const { service } = stubService({ rows: huge });
      const node = await service.create({ name: '溢出', parentId: null }, operator, IP);
      // 告警是容量信号，不是拦截：业务照常成功
      assert.equal(node.sortOrder, 2002);
      await service.create({ name: '溢出2', parentId: null }, operator, IP);
    } finally {
      logger.warn = originalWarn;
    }
    // 只报一次：两次写都超阈值，但日志里只有一行（否则每次写刷屏会淹掉真故障）
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].ctx, { rows: 2001, threshold: 2000 });
  });
});
