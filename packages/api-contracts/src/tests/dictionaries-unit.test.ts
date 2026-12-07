// 单位档案契约单测（随 pnpm test:packages）：锁住与品牌对齐的口径——
// 1. 新建不接受 status（传了会被服务层静默丢弃）；
// 2. 编辑必须带 version（乐观锁令牌，缺了就退回"后写盖前写"）；
// 3. 删除的 version 必填（2026-11-04 起与品牌同口径，可选就是静默关掉防护，坑 138）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BatchDeleteResultSchema, BatchStatusResultSchema } from '../core/batch-result.js';
import { ERR } from '../core/errors.js';
import { PAGE_SIZE_MAX } from '../core/pagination.js';
import {
  UnitBatchIdsSchema,
  UnitBatchStatusSchema,
  UnitDeleteSchema,
  UnitDtoSchema,
  UnitIdSchema,
  UnitListQuerySchema,
  UnitListRowSchema,
  UNIT_NAME_MAX,
  UnitSaveSchema,
  UnitUpdateSchema,
  unitContracts,
} from '../dictionaries/unit.js';

test('UnitSaveSchema：只声明 name，多传的 status 作为未知字段被拒收（strict）', () => {
  const r = UnitSaveSchema.safeParse({ name: '件', status: 'disabled' });
  assert.ok(!r.success);
  assert.ok(r.error.issues.some((i) => i.code === 'unrecognized_keys' && i.keys.includes('status')));
});

test('UnitSaveSchema：name 仍走统一名称字段（trim + 限长 UNIT_NAME_MAX）', () => {
  assert.deepEqual(UnitSaveSchema.safeParse({ name: '  件  ' }).data, { name: '件' });
  // 上限由契约常量导出（前端 maxlength 也用它），这里按常量对拍：
  // 改 requiredTextField 的数字而不改常量、或反过来，这条都会红。
  assert.equal(UnitSaveSchema.safeParse({ name: ''.padEnd(UNIT_NAME_MAX, '字') }).success, true);
  const tooLong = UnitSaveSchema.safeParse({ name: ''.padEnd(UNIT_NAME_MAX + 1, '字') });
  assert.equal(tooLong.success, false);
  assert.match(tooLong.error?.issues[0]?.message ?? '', new RegExp(`最长 ${UNIT_NAME_MAX} 个字符`));
});

test('UnitUpdateSchema：缺 version 直接拒（乐观锁令牌必填）', () => {
  const r = UnitUpdateSchema.safeParse({ id: '1', name: '件' });
  assert.equal(r.success, false);
  assert.equal(r.error?.issues.some((i) => i.path[0] === 'version'), true);
  // 补齐 version 后同一 body 通过（证明上一条拒的就是 version，不是别的字段）
  assert.equal(UnitUpdateSchema.safeParse({ id: '1', name: '件', version: 0 }).success, true);
});

test('UnitUpdateSchema：status 可选，负 version 拒绝', () => {
  assert.equal(UnitUpdateSchema.safeParse({ id: '1', name: '件', version: 0, status: 'disabled' }).success, true);
  assert.equal(UnitUpdateSchema.safeParse({ id: '1', name: '件', version: -1 }).success, false);
});

test('UnitDeleteSchema：version 必填（删除不可逆，缺省 = 静默关掉乐观锁），带了不得为负', () => {
  assert.equal(UnitDeleteSchema.safeParse({ id: '1' }).success, false);
  assert.equal(UnitDeleteSchema.safeParse({ id: '1', version: 0 }).success, true);
  assert.equal(UnitDeleteSchema.safeParse({ id: '1', version: -1 }).success, false);
});

test('UnitIdSchema：详情读体只收 id（与 BrandIdSchema 同口径），多传字段被 strip', () => {
  const r = UnitIdSchema.safeParse({ id: '7', version: 3 });
  assert.equal(r.success, true);
  assert.deepEqual(r.data, { id: '7' });
  assert.equal(UnitIdSchema.safeParse({ id: '0' }).success, false);
});

test('UnitDtoSchema：version 是必读字段（列表/详情都要回传）', () => {
  assert.equal('version' in UnitDtoSchema.shape, true);
  const base = { id: '1', name: '件', status: 'enabled', createdAt: '2026-10-29 10:00:00' };
  assert.equal(UnitDtoSchema.safeParse(base).success, false);
  assert.equal(UnitDtoSchema.safeParse({ ...base, version: 0 }).success, true);
});

test('单位版本冲突错误码：叶子值扁平、PRODUCT 域前缀', () => {
  assert.equal(ERR.DICTIONARY.UNIT_VERSION_CONFLICT, 'DICTIONARY_UNIT_VERSION_CONFLICT');
});

// ---------------- 2026-10-29 列表分页 / 引用可见性 / 批量 ----------------

test('UnitListQuerySchema：分页有默认值，status 可选，非法状态给中文', () => {
  const r = UnitListQuerySchema.safeParse({});
  assert.equal(r.success, true);
  assert.deepEqual(r.data, { page: 1, pageSize: 20 });
  assert.equal(UnitListQuerySchema.safeParse({ status: 'disabled' }).success, true);
  assert.equal(UnitListQuerySchema.safeParse({ status: 'gone' }).success, false);
  // pageSize 上限是跨端常量 PAGE_SIZE_MAX（前端"导出全量"逐页拉取依赖同一值）
  assert.equal(UnitListQuerySchema.safeParse({ pageSize: PAGE_SIZE_MAX + 1 }).success, false);
});

test('UnitListRowSchema：与 DTO 同形，不再带 productCount（引用可见性已下线）', () => {
  const row = { id: '1', name: '件', status: 'enabled', version: 0, createdAt: '2026-10-29 10:00:00' };
  assert.equal(UnitListRowSchema.safeParse(row).success, true);
  // 多传的 productCount 被 strip 掉（全仓无 .strict()），不会把聚合列偷偷带回来
  assert.equal('productCount' in (UnitListRowSchema.safeParse({ ...row, productCount: 3 }).data as object), false);
});

test('unitList 端点响应是 {list,total}：旧形态（只 list）不再通过', () => {
  const response = unitContracts.unitList.responseSchema;
  assert.ok(response);
  assert.equal(response.safeParse({ list: [] }).success, false);
  assert.equal(response.safeParse({ list: [], total: 0 }).success, true);
});

test('unitOptions 端点：零参（无 bodySchema，2026-11-25 口径与品牌对齐），响应 list 元素只含 id/name/status', () => {
  const endpoint = unitContracts.unitOptions as unknown as {
    bodySchema?: unknown;
    responseSchema: { safeParse: (v: unknown) => { success: boolean } };
  };
  assert.equal('bodySchema' in endpoint && endpoint.bodySchema != null, false);
  assert.equal(
    endpoint.responseSchema.safeParse({ list: [{ id: '1', name: '件', status: 'enabled' }] }).success,
    true,
  );
  assert.equal(endpoint.responseSchema.safeParse({ list: [{ id: '1' }] }).success, false);
});

test('UnitBatchIdsSchema：空选择与超上限都给中文（与品牌同口径 200）', () => {
  const empty = UnitBatchIdsSchema.safeParse({ ids: [] });
  assert.equal(empty.success, false);
  assert.equal(empty.error?.issues[0]?.message, '请先勾选单位');
  const tooMany = UnitBatchIdsSchema.safeParse({ ids: Array.from({ length: 201 }, (_, i) => String(i + 1)) });
  assert.equal(tooMany.success, false);
  assert.equal(tooMany.error?.issues[0]?.message, '单次最多 200 个单位');
  assert.equal(UnitBatchIdsSchema.safeParse({ ids: Array.from({ length: 200 }, (_, i) => String(i + 1)) }).success, true);
});

test('UnitBatchStatusSchema：批量启停必须带目标状态', () => {
  assert.equal(UnitBatchStatusSchema.safeParse({ ids: ['1', '2'] }).success, false);
  assert.equal(UnitBatchStatusSchema.safeParse({ ids: ['1', '2'], status: 'disabled' }).success, true);
});

test('BatchDeleteResultSchema（单位批量删除响应）：skipped 带 name/reason，reasonCode 只认 missing·referenced', () => {
  const r = BatchDeleteResultSchema.safeParse({
    deleted: 1,
    skipped: [
      { id: '8', name: '箱', reason: '已被商品引用', reasonCode: 'referenced' },
      { id: '9', name: '#9', reason: '不存在或已被删除', reasonCode: 'missing' },
    ],
  });
  assert.equal(r.success, true);
  assert.equal(BatchDeleteResultSchema.safeParse({ deleted: 0, skipped: [{ id: '8' }] }).success, false);
  assert.equal(
    BatchDeleteResultSchema.safeParse({
      deleted: 0,
      skipped: [{ id: '8', name: '箱', reason: 'x', reasonCode: 'has_stock' }],
    }).success,
    false,
  );
});

test('UnitUpdateSchema：name/status 全缺省直接拒（差量提交至少要一项，空保存不该发请求）', () => {
  const r = UnitUpdateSchema.safeParse({ id: '1', version: 0 });
  assert.equal(r.success, false);
  assert.equal(r.error?.issues[0]?.message, '至少要提交一个要改动的字段');
  assert.deepEqual(r.error?.issues[0]?.path, ['name']);
});

test('UnitUpdateSchema：只带 status 也合法（只改启停不该被逼着回传 name）', () => {
  const r = UnitUpdateSchema.safeParse({ id: '1', version: 3, status: 'disabled' });
  assert.equal(r.success, true);
  assert.equal('name' in (r.data as object), false);
});

test('BatchStatusResultSchema（单位批量启停响应）：updated + skipped（already/missing），未知 reason 拒', () => {
  assert.equal(
    BatchStatusResultSchema.safeParse({ updated: 1, skipped: [{ id: '2', reason: 'already' }] }).success,
    true,
  );
  assert.equal(
    BatchStatusResultSchema.safeParse({ updated: 0, skipped: [{ id: '2', reason: 'missing' }] }).success,
    true,
  );
  assert.equal(
    BatchStatusResultSchema.safeParse({ updated: 0, skipped: [{ id: '2', reason: 'deleted' }] }).success,
    false,
  );
});

test('unitDetail 端点：只按 id 取，多余的筛选字段被 strip', () => {
  const body = (
    unitContracts.unitDetail as unknown as {
      bodySchema: { safeParse: (v: unknown) => { success: boolean; data?: unknown } };
    }
  ).bodySchema;
  const r = body.safeParse({ id: '7', keyword: '箱' });
  assert.equal(r.success, true);
  assert.deepEqual(r.data, { id: '7' });
});
