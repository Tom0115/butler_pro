// 商品分类契约单测（2026-11-06 与品牌/单位对齐）：锁住差量提交与树/排序的三条口径——
// 1. 编辑只发真变字段（name / parentId 均可缺省），一个字段都没发直接拒；
// 2. parentId 是「可空 + 可缺省」三态：null = 移到一级，undefined = 不改（省略不等于移级）；
// 3. version 必填（编辑/删除都是「看到即改」，缺了就等于关掉乐观锁）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORY_SORT_IDS_MAX,
  CATEGORY_SORT_ORDER_MAX,
  CategoryIdSchema,
  CategoryNodeSchema,
  CategorySaveSchema,
  CategorySortSchema,
  CategoryUpdateSchema,
} from '../master-data/category.js';

test('CategorySaveSchema：name 必填，parentId 可空但必填（省略会被当作没传而拒）', () => {
  assert.equal(CategorySaveSchema.safeParse({ name: '五金' }).success, false);
  assert.equal(CategorySaveSchema.safeParse({ name: '五金', parentId: null }).success, true);
  assert.equal(CategorySaveSchema.safeParse({ name: '五金', parentId: 3 }).success, true);
  // 新建时 sortOrder 可选（缺省追加同级末位）
  assert.equal(CategorySaveSchema.safeParse({ name: '五金', parentId: null, sortOrder: 2 }).success, true);
});

test('CategoryUpdateSchema：两个字段全缺省直接拒（空保存不该发请求）', () => {
  const r = CategoryUpdateSchema.safeParse({ id: 1, version: 0 });
  assert.equal(r.success, false);
  assert.equal(r.error?.issues[0]?.message, '至少要提交一个要改动的字段');
  assert.deepEqual(r.error?.issues[0]?.path, ['name']);
});

test('CategoryUpdateSchema：只带 name 合法，且 data 里没有 parentId（不被迫回传上级）', () => {
  const r = CategoryUpdateSchema.safeParse({ id: 1, version: 3, name: '电动工具' });
  assert.equal(r.success, true);
  assert.equal('parentId' in (r.data as object), false);
});

test('CategoryUpdateSchema：parentId 三态——null=移到一级、数字=换父、省略=不改', () => {
  const toRoot = CategoryUpdateSchema.safeParse({ id: 1, version: 3, parentId: null });
  assert.equal(toRoot.success, true);
  assert.equal((toRoot.data as { parentId?: number | null }).parentId, null);

  const move = CategoryUpdateSchema.safeParse({ id: 1, version: 3, parentId: 9 });
  assert.equal(move.success, true);
  assert.equal((move.data as { parentId?: number | null }).parentId, 9);

  // 省略时不出现该键，服务层据此判「不改」（与 null 的「移到一级」区分）
  const untouched = CategoryUpdateSchema.safeParse({ id: 1, version: 3, name: '电动工具' });
  assert.equal('parentId' in (untouched.data as object), false);
});

test('CategoryUpdateSchema：version 必填（缺了等于关掉乐观锁），负值拒', () => {
  assert.equal(CategoryUpdateSchema.safeParse({ id: 1, name: '电动工具' }).success, false);
  assert.equal(CategoryUpdateSchema.safeParse({ id: 1, version: -1, name: '电动工具' }).success, false);
});

test('CategoryIdSchema：删除的 version 必填（不可逆动作不留缺省口子）', () => {
  assert.equal(CategoryIdSchema.safeParse({ id: 1 }).success, false);
  assert.equal(CategoryIdSchema.safeParse({ id: 1, version: 0 }).success, true);
});

test('CategoryNodeSchema：读侧必须带 version；sortOrder 受列上界约束', () => {
  const base = { id: 1, parentId: null, name: '五金', sortOrder: 1 };
  assert.equal(CategoryNodeSchema.safeParse(base).success, false);
  assert.equal(CategoryNodeSchema.safeParse({ ...base, version: 0 }).success, true);
  assert.equal(
    CategoryNodeSchema.safeParse({ ...base, version: 0, sortOrder: CATEGORY_SORT_ORDER_MAX + 1 }).success,
    false,
  );
});

test('CategorySortSchema：空数组、重复 id、超上限都给中文拒', () => {
  assert.equal(CategorySortSchema.safeParse({ parentId: null, ids: [] }).success, false);
  const dup = CategorySortSchema.safeParse({ parentId: null, ids: [1, 1] });
  assert.equal(dup.success, false);
  assert.equal(dup.error?.issues[0]?.message, '排序列表存在重复分类');
  const tooMany = CategorySortSchema.safeParse({
    parentId: null,
    ids: Array.from({ length: CATEGORY_SORT_IDS_MAX + 1 }, (_, i) => i + 1),
  });
  assert.equal(tooMany.success, false);
  assert.equal(CategorySortSchema.safeParse({ parentId: 5, ids: [1, 2, 3] }).success, true);
});
