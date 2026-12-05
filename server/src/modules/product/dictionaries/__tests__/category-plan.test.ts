import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORY_MAX_LEVEL,
  CATEGORY_SORT_ORDER_MAX,
  ERR,
} from '@butler/api-contracts';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import {
  assertNoChildCategories,
  assertNotReferencedByProducts,
  assertRowsWithinCapacity,
  assertSiblingNameAvailable,
  categoryCreateLogEntry,
  categoryDeleteLogEntry,
  categoryUpdateLogEntry,
  CATEGORY_CAS,
  CATEGORY_DELETE_FK_IN_USE,
  CATEGORY_NAME_DUPLICATED,
  CATEGORY_NOT_FOUND,
  CATEGORY_PARENT_NOT_FOUND,
  nextSiblingSortOrder,
  planCategoryCreate,
  planCategoryUpdate,
  toCategoryNode,
  type CategoryRow,
} from '../category-plan.js';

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

const CHAIN: CategoryRow[] = [row(1, null), row(2, 1), row(3, 2), row(4, 3), row(5, 4)];

const operator = { id: 1n, username: 'tester' };

const bizOf = (e: unknown) => e as BizException;

async function rejectsBiz(fn: () => unknown | Promise<unknown>, code: string, pattern?: RegExp) {
  await assert.rejects(
    () => Promise.resolve().then(fn),
    (e: unknown) =>
      e instanceof BizException &&
      bizOf(e).bizCode === code &&
      (pattern === undefined || pattern.test(bizOf(e).bizMessage)),
  );
}

describe('CATEGORY_CAS 真相表（域内错误文案单源）', () => {
  it('notFound/conflict 码与文案固定', () => {
    assert.deepEqual(CATEGORY_CAS.notFound, CATEGORY_NOT_FOUND);
    assert.deepEqual(CATEGORY_CAS.conflict, {
      code: ERR.DICTIONARY.CATEGORY_VERSION_CONFLICT,
      message: '该分类已被他人修改，请刷新后重试',
    });
    assert.equal(CATEGORY_CAS.domain, 'category');
  });

  it('重名沿用 PRODUCT 码域、上级缺失用 DICTIONARY 码（backend.md L54 口径）', () => {
    assert.equal(CATEGORY_NAME_DUPLICATED.code, ERR.PRODUCT.NAME_DUPLICATED);
    assert.equal(CATEGORY_PARENT_NOT_FOUND.code, ERR.DICTIONARY.CATEGORY_NOT_FOUND);
    assert.notEqual(CATEGORY_PARENT_NOT_FOUND.message, CATEGORY_NOT_FOUND.message);
  });
});

describe('planCategoryCreate', () => {
  it('父级不存在 → 上级分类不存在', async () => {
    await rejectsBiz(
      () => planCategoryCreate(CHAIN, { name: '插座', parentId: 404n }),
      ERR.DICTIONARY.CATEGORY_NOT_FOUND,
      /上级分类不存在/,
    );
  });

  it('第 6 级拒（父级深度 5 + 1 > 上限），文案带"上级已在第 5 级"', async () => {
    await rejectsBiz(
      () => planCategoryCreate(CHAIN, { name: '插座', parentId: 5n }),
      ERR.DICTIONARY.CATEGORY_LEVEL_EXCEEDED,
      /该上级已在第 5 级，不能再建子级/,
    );
  });

  it('第 5 级过：返回父行与同级末位序号（兄弟 max=5 → 6）', () => {
    const plan = planCategoryCreate(CHAIN, { name: '插座', parentId: 4n });
    assert.equal(plan.parentId, 4n);
    assert.equal(plan.parent?.id, 4n);
    assert.equal(plan.sortOrder, 6);
  });

  it('一级建档：parent 为 null、序号落根级末位', () => {
    const rows = [row(1, null, '家电', 1), row(2, 1, '开关', 1)];
    const plan = planCategoryCreate(rows, { name: '五金', parentId: null });
    assert.equal(plan.parent, null);
    assert.equal(plan.parentId, null);
    assert.equal(plan.sortOrder, 2);
  });

  it('同级归一重名拒绝（大小写变体）', async () => {
    await rejectsBiz(
      () => planCategoryCreate([row(1, null, 'PC')], { name: 'pc', parentId: null }),
      ERR.PRODUCT.NAME_DUPLICATED,
      /同级下已存在同名分类/,
    );
  });

  it('异父同名放行（唯一性作用域是同级兄弟；目标父下无子级 → 序号 1）', () => {
    const rows = [row(1, null, '家电'), row(2, 1, '开关'), row(3, null, '五金')];
    const plan = planCategoryCreate(rows, { name: '开关', parentId: 3n });
    assert.equal(plan.sortOrder, 1);
  });
});

describe('nextSiblingSortOrder 序号上界', () => {
  it('无同级 → 1', () => {
    assert.equal(nextSiblingSortOrder([], null), 1);
    assert.equal(nextSiblingSortOrder(CHAIN, 404n), 1);
  });

  it('max = 上界 - 1 → 落到上界', () => {
    const rows = [row(1, null, '家电'), row(2, 1, 'A', CATEGORY_SORT_ORDER_MAX - 1)];
    assert.equal(nextSiblingSortOrder(rows, 1n), CATEGORY_SORT_ORDER_MAX);
  });

  it('max = 上界 → 拒绝（CATEGORY_CAPACITY_EXCEEDED）', async () => {
    const rows = [row(1, null, '家电'), row(2, 1, 'A', CATEGORY_SORT_ORDER_MAX)];
    await rejectsBiz(
      () => nextSiblingSortOrder(rows, 1n),
      ERR.DICTIONARY.CATEGORY_CAPACITY_EXCEEDED,
      /排序号已达上限/,
    );
  });
});

describe('assertSiblingNameAvailable（提示层预检）', () => {
  it('excludeId 排除自身：只改大小写/零宽形态放行', () => {
    const rows = [row(1, null, 'PC')];
    assert.doesNotThrow(() => assertSiblingNameAvailable(rows, 'pc', null, 1n));
  });

  it('不排除自身时归一重名拒绝', async () => {
    await rejectsBiz(
      () => assertSiblingNameAvailable([row(1, null, 'PC')], 'pc', null),
      ERR.PRODUCT.NAME_DUPLICATED,
    );
  });
});

describe('planCategoryUpdate 差量真相表', () => {
  it('同名同父 → { changed: false }（no-op 恒等）', () => {
    const plan = planCategoryUpdate(CHAIN, CHAIN[1], { name: 'C2', parentId: '1' });
    assert.deepEqual(plan, { changed: false });
  });

  it('只改名：nameChanged=true、parentChanged=false、sortOrder undefined', () => {
    const plan = planCategoryUpdate(CHAIN, CHAIN[1], { name: '面板' });
    assert.equal(plan.changed, true);
    if (!plan.changed) return;
    assert.equal(plan.nameChanged, true);
    assert.equal(plan.parentChanged, false);
    assert.equal(plan.sortOrder, undefined);
    assert.equal(plan.nextName, '面板');
  });

  it('只换父：nextName=旧名（坑 178：换父用 resultingName=旧名查重）、序号落新同级末位', () => {
    const rows = [row(1, null), row(2, null), row(3, 2, 'A', 1), row(4, 2, 'B', 7), row(5, null, 'C', 1)];
    const current = rows[4];
    const plan = planCategoryUpdate(rows, current, { parentId: '2' });
    assert.equal(plan.changed, true);
    if (!plan.changed) return;
    assert.equal(plan.nameChanged, false);
    assert.equal(plan.nextName, 'C');
    assert.equal(plan.parentChanged, true);
    assert.equal(plan.targetParentId, 2n);
    assert.equal(plan.sortOrder, 8);
  });

  it('parentId:null → 移到一级（targetParentId=null）', () => {
    const rows = [row(1, null), row(2, 1, 'A', 4), row(3, 1, 'B', 1)];
    const plan = planCategoryUpdate(rows, rows[1], { parentId: null });
    assert.equal(plan.changed, true);
    if (!plan.changed) return;
    assert.equal(plan.targetParentId, null);
    assert.equal(plan.sortOrder, 2);
  });

  it('移动到自身 → CATEGORY_CYCLE', async () => {
    await rejectsBiz(
      () => planCategoryUpdate(CHAIN, CHAIN[2], { name: 'C3', parentId: '3' }),
      ERR.DICTIONARY.CATEGORY_CYCLE,
    );
  });

  it('移动到自己的子孙下 → CATEGORY_CYCLE', async () => {
    await rejectsBiz(
      () => planCategoryUpdate(CHAIN, CHAIN[1], { name: 'C2', parentId: '4' }),
      ERR.DICTIONARY.CATEGORY_CYCLE,
    );
  });

  it('移动后分支过深 → LEVEL_EXCEEDED（文案带"将到第 7 级"）', async () => {
    const rows = [...CHAIN, row(6, null), row(7, 6)];
    await rejectsBiz(
      () => planCategoryUpdate(rows, rows[5], { name: 'C6', parentId: '5' }),
      ERR.DICTIONARY.CATEGORY_LEVEL_EXCEEDED,
      /移动后该分支将到第 7 级/,
    );
  });

  it('刚好 5 级放行（4 挂到 2 下：2 深度 2 + 1 + 子树 1 = 4）', () => {
    const plan = planCategoryUpdate(CHAIN, CHAIN[3], { name: 'C4', parentId: '2' });
    assert.equal(plan.changed, true);
  });

  it('目标父级不存在 → 上级分类不存在', async () => {
    await rejectsBiz(
      () => planCategoryUpdate(CHAIN, CHAIN[1], { name: 'C2', parentId: '404' }),
      ERR.DICTIONARY.CATEGORY_NOT_FOUND,
      /上级分类不存在/,
    );
  });

  it('换父不改名，撞目标同级归一重名 → NAME_DUPLICATED 且不落库', async () => {
    const rows = [
      row(1, null, '家电'),
      row(2, null, '五金'),
      row(3, 2, '开\u200b关'),
      row(4, 1, '开关'),
    ];
    await rejectsBiz(
      () => planCategoryUpdate(rows, rows[2], { parentId: '1' }),
      ERR.PRODUCT.NAME_DUPLICATED,
      /同级下已存在同名分类/,
    );
  });

  it('只改大小写形态的改名放行（excludeId 排除自身）', () => {
    const rows = [row(1, null, 'PC')];
    const plan = planCategoryUpdate(rows, rows[0], { name: 'pc', parentId: null });
    assert.equal(plan.changed, true);
    if (!plan.changed) return;
    assert.equal(plan.sortOrder, undefined);
  });

  it('换父到已顶上界的同级 → 序号上界拒绝（CATEGORY_CAPACITY_EXCEEDED）', async () => {
    const rows = [
      row(1, null, '家电'),
      row(2, null, '五金'),
      row(3, 2, 'A', CATEGORY_SORT_ORDER_MAX),
      row(4, 2, 'B', 1),
      row(5, null, 'M'),
    ];
    await rejectsBiz(
      () => planCategoryUpdate(rows, rows[4], { parentId: '2' }),
      ERR.DICTIONARY.CATEGORY_CAPACITY_EXCEEDED,
    );
  });
});

describe('删除断言', () => {
  it('无子级放行；有子级 → HAS_CHILDREN 且文案带数量', async () => {
    assert.doesNotThrow(() => assertNoChildCategories(0));
    await rejectsBiz(
      () => assertNoChildCategories(2),
      ERR.DICTIONARY.CATEGORY_HAS_CHILDREN,
      /存在 2 个子分类，请先删除子分类/,
    );
  });

  it('无引用放行；被引用 → IN_USE 且文案指向商品列表（含停用商品提示）', async () => {
    assert.doesNotThrow(() => assertNotReferencedByProducts(null));
    await rejectsBiz(
      () => assertNotReferencedByProducts({ id: 7n }),
      ERR.PRODUCT.IN_USE,
      /已被商品引用.*隐藏停用商品/,
    );
  });

  it('删除 FK 兜底文案与引用拒绝文案是两条（锁内拒绝 vs 并发挂载）', () => {
    assert.equal(CATEGORY_DELETE_FK_IN_USE.code, ERR.PRODUCT.IN_USE);
    assert.match(CATEGORY_DELETE_FK_IN_USE.message, /删除瞬间有商品挂上了该分类/);
  });
});

describe('assertRowsWithinCapacity 全表护栏', () => {
  it('恰好 5000 行放行', () => {
    const rows = Array.from({ length: 5000 }, (_, i) => row(i + 1, null, `N${i + 1}`));
    assert.doesNotThrow(() => assertRowsWithinCapacity(rows));
  });

  it('超过 5000 行拒绝（CATEGORY_CAPACITY_EXCEEDED，文案只承诺新增/移动）', async () => {
    const rows = Array.from({ length: 5001 }, (_, i) => row(i + 1, null, `N${i + 1}`));
    await rejectsBiz(
      () => assertRowsWithinCapacity(rows),
      ERR.DICTIONARY.CATEGORY_CAPACITY_EXCEEDED,
      /分类总数超过 5000，暂不支持新增\/移动分类/,
    );
  });
});

describe('toCategoryNode wire 映射', () => {
  it('BigInt → 字符串 id、null 父级保持 null、五键同形', () => {
    assert.deepEqual(toCategoryNode(row(2, 1, '开关', 7, 3)), {
      id: '2',
      parentId: '1',
      name: '开关',
      sortOrder: 7,
      version: 3,
    });
    assert.deepEqual(toCategoryNode(row(1, null, '家电', 1, 0)), {
      id: '1',
      parentId: null,
      name: '家电',
      sortOrder: 1,
      version: 0,
    });
  });
});

describe('categoryCreateLogEntry 审计形状（坑 202：detail 带 name+parentId 基线）', () => {
  it('一级建档：targetDesc 带「（一级）」，detail 四键精确', () => {
    const plan = { parentId: null, parent: null, sortOrder: 2 };
    const entry = categoryCreateLogEntry(operator, { id: 9n, name: '五金', sortOrder: 2 }, plan);
    assert.equal(entry.module, 'product');
    assert.equal(entry.action, 'category_create');
    assert.equal(entry.targetId, 9n);
    assert.equal(entry.targetDesc, '分类 五金（一级）');
    assert.deepEqual(entry.detail, { name: '五金', parentId: null, parentName: null, sortOrder: 2 });
  });

  it('子级建档：targetDesc 带上级名，detail 记 parentId+parentName', () => {
    const plan = { parentId: 1n, parent: row(1, null, '家电'), sortOrder: 1 };
    const entry = categoryCreateLogEntry(operator, { id: 9n, name: '插座', sortOrder: 1 }, plan);
    assert.equal(entry.targetDesc, '分类 插座（上级：家电）');
    assert.deepEqual(entry.detail, {
      name: '插座',
      parentId: '1',
      parentName: '家电',
      sortOrder: 1,
    });
  });
});

describe('categoryUpdateLogEntry 审计形状（只记真变维度）', () => {
  it('只改名 → detail 仅 nameFrom/nameTo 两键', () => {
    const before = row(2, 1, 'A', 3, 0);
    const plan = { changed: true as const, nameChanged: true, nextName: 'A2', parentChanged: false, targetParentId: 1n, sortOrder: undefined };
    const entry = categoryUpdateLogEntry(operator, before, { id: 2n, name: 'A2' }, plan);
    assert.equal(entry.action, 'category_update');
    assert.equal(entry.targetDesc, '分类 A2');
    assert.deepEqual(entry.detail, { nameFrom: 'A', nameTo: 'A2' });
  });

  it('只换父且序号恰同值 → detail 仅 parentMoved 三键', () => {
    const before = row(3, 2, 'A', 1, 0);
    const plan = { changed: true as const, nameChanged: false, nextName: 'A', parentChanged: true, targetParentId: 1n, sortOrder: 1 };
    const entry = categoryUpdateLogEntry(operator, before, { id: 3n, name: 'A' }, plan);
    assert.deepEqual(entry.detail, {
      parentMoved: true,
      parentIdFrom: '2',
      parentIdTo: '1',
    });
  });

  it('换父落末位 → 追加 sortOrderFrom/sortOrderTo（P3-2）', () => {
    const before = row(3, 2, 'A', 1, 0);
    const plan = { changed: true as const, nameChanged: false, nextName: 'A', parentChanged: true, targetParentId: 1n, sortOrder: 8 };
    const entry = categoryUpdateLogEntry(operator, before, { id: 3n, name: 'A' }, plan);
    assert.deepEqual(entry.detail, {
      parentMoved: true,
      parentIdFrom: '2',
      parentIdTo: '1',
      sortOrderFrom: 1,
      sortOrderTo: 8,
    });
  });

  it('改名+换父+挪位并发 → 五键齐备', () => {
    const before = row(3, 2, 'A', 1, 0);
    const plan = { changed: true as const, nameChanged: true, nextName: 'A2', parentChanged: true, targetParentId: 1n, sortOrder: 8 };
    const entry = categoryUpdateLogEntry(operator, before, { id: 3n, name: 'A2' }, plan);
    assert.deepEqual(entry.detail, {
      nameFrom: 'A',
      nameTo: 'A2',
      parentMoved: true,
      parentIdFrom: '2',
      parentIdTo: '1',
      sortOrderFrom: 1,
      sortOrderTo: 8,
    });
  });
});

describe('categoryDeleteLogEntry 审计形状', () => {
  it('一级删除：targetDesc 带「（一级）」，detail 三键、上级为 null', () => {
    const entry = categoryDeleteLogEntry(operator, { id: 1n, name: '家电', parentId: null }, null);
    assert.equal(entry.action, 'category_delete');
    assert.equal(entry.targetId, 1n);
    assert.equal(entry.targetDesc, '分类 家电（一级）');
    assert.deepEqual(entry.detail, { name: '家电', parentId: null, parentName: null });
  });

  it('子级删除：targetDesc 带上级名，detail 记 parentId+parentName', () => {
    const entry = categoryDeleteLogEntry(operator, { id: 2n, name: '插座', parentId: 1n }, '家电');
    assert.equal(entry.targetDesc, '分类 插座（上级：家电）');
    assert.deepEqual(entry.detail, { name: '插座', parentId: '1', parentName: '家电' });
  });
});

describe('常量与契约一致性', () => {
  it('层级上限与契约同源', () => {
    assert.equal(CATEGORY_MAX_LEVEL, 5);
  });
});
