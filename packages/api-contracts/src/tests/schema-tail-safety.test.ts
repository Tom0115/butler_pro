// 基座 schema「可拆/封口」护栏（2026-10-29）
//
// 背景：zod 4 里对象级 `.refine()`/`.superRefine()`/`.check()` 会把 schema 标记为「含 refinement」，
// 此后 `pick/omit/partial/merge` 与「覆盖已有键的 extend」会在**调用那一刻**抛错
// （`.pick() cannot be used on object schemas containing refinements`），
// 而 TypeScript 完全不拦（实测 tsc --noEmit exit 0）——把运行时陷阱变成编译期错误的唯一办法
// 是别让 refine 落进会被复用的基座。本测试就是那条口径的可执行版本：
//
// - SPLITTABLE：设计上必须可拆的共享基座（其余 schema 在它们上面拼装）。有人给它们加了
//   对象级 refine，这里立刻红，报错原文就是那句 "containing refinements"。
// - SEALED：有意封口的终端 schema（跨字段校验落在这里）。它们必须**不可拆**（锁住"终端"
//   这个意图：谁去掉 refine 就得来改这份清单，等于强制一次决策），但**必须可 extend 新键**
//   （RangeQuerySchema 正是靠 `.extend({ 新键 })` 长出 12 个查询 schema 的）。
//
// 注意判定边界：字段级 `.transform()`（如 idListField 的去重）不算 refinement，
// 不影响 pick/omit/partial/merge，也不影响被 pick 出来的字段继续 transform。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { PageQuerySchema } from '../core/endpoint.js';
import { BrandBatchIdsSchema, BrandBatchStatusSchema, BrandSaveSchema, BrandUpdateSchema } from '../master-data/brand.js';
import { CategorySaveSchema, CategoryUpdateSchema } from '../master-data/category.js';
import { UnitBatchIdsSchema, UnitBatchStatusSchema, UnitCreateSchema, UnitUpdateSchema } from '../master-data/unit.js';
import { CustomerSaveSchema, CustomerUpdateSchema } from '../customer.js';
import {
  ProductBatchCategorySchema,
  ProductBatchIdsSchema,
  ProductBatchStatusSchema,
  ProductCreateSchema,
  ProductUpdateSchema,
} from '../product/product.js';
import { RangeQuerySchema } from '../report.js';
import { SaleHoldSaveSchema } from '../sales/sales.js';

// 可拆基座：被其他 schema `.extend`/`.merge`/拼装，且没有跨字段校验
const SPLITTABLE = {
  PageQuerySchema,
  UnitBatchIdsSchema,
  UnitBatchStatusSchema,
  BrandBatchIdsSchema,
  BrandBatchStatusSchema,
  ProductBatchIdsSchema,
  ProductBatchStatusSchema,
  ProductBatchCategorySchema,
  UnitCreateSchema,
  BrandSaveSchema,
  CategorySaveSchema,
  CategoryUpdateSchema,
  CustomerSaveSchema,
  CustomerUpdateSchema,
  SaleHoldSaveSchema,
} as const;

// 封口 schema：跨字段校验的最终归宿，禁止拆键重组
const SEALED = {
  RangeQuerySchema,
  ProductCreateSchema,
  ProductUpdateSchema,
  BrandUpdateSchema,
  UnitUpdateSchema,
} as const;

const pickOf = (s: z.ZodType) => (s as unknown as { pick: (k: Record<string, true>) => unknown }).pick({});
const omitOf = (s: z.ZodType) => (s as unknown as { omit: (k: Record<string, true>) => unknown }).omit({});
const partialOf = (s: z.ZodType) => (s as unknown as { partial: () => unknown }).partial();
const mergeOf = (s: z.ZodType) => (s as unknown as { merge: (o: unknown) => unknown }).merge(z.object({}));
const extendOf = (s: z.ZodType) =>
  (s as unknown as { extend: (o: Record<string, unknown>) => unknown }).extend({ __probeKey: z.number().optional() });

const SPLIT_OPS: ReadonlyArray<readonly [string, (s: z.ZodType) => unknown]> = [
  ['pick', pickOf],
  ['omit', omitOf],
  ['partial', partialOf],
  ['merge', mergeOf],
];

test('清单自检：两份清单不重叠，且条目数达到下限（防被清空后静默通过）', () => {
  const splittable = Object.keys(SPLITTABLE);
  const sealed = Object.keys(SEALED);
  assert.ok(splittable.length >= 12, `可拆基座只剩 ${splittable.length} 个，清单可能被删过`);
  assert.ok(sealed.length >= 3, `封口清单只剩 ${sealed.length} 个，清单可能被删过`);
  for (const name of sealed) {
    assert.ok(!splittable.includes(name), `${name} 同时出现在两份清单里`);
  }
});

test('可拆基座：pick/omit/partial/merge 与 extend 新键都必须能构造（不得混入对象级 refine）', () => {
  const offenders: string[] = [];
  for (const [name, schema] of Object.entries(SPLITTABLE)) {
    for (const [op, run] of SPLIT_OPS) {
      try {
        run(schema);
      } catch (e) {
        offenders.push(`${name}.${op}() 抛错：${(e as Error).message.split('\n')[0]}`);
      }
    }
    try {
      extendOf(schema);
    } catch (e) {
      offenders.push(`${name}.extend({ 新键 }) 抛错：${(e as Error).message.split('\n')[0]}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('封口 schema：拆键必须抛（守住"终端"意图），但 extend 新键必须可用', () => {
  const silentlySplittable: string[] = [];
  const notExtendable: string[] = [];
  for (const [name, schema] of Object.entries(SEALED)) {
    for (const [op, run] of SPLIT_OPS) {
      try {
        run(schema);
        silentlySplittable.push(`${name}.${op}()`);
      } catch {
        // 预期路径
      }
    }
    try {
      extendOf(schema);
    } catch (e) {
      notExtendable.push(`${name}：${(e as Error).message.split('\n')[0]}`);
    }
  }
  assert.deepEqual(
    silentlySplittable,
    [],
    '这些调用没抛错，说明对象级校验被移走了：确认本次改动后，把它从 SEALED 移进 SPLITTABLE（或补回校验）',
  );
  assert.deepEqual(notExtendable, [], '封口 schema 必须仍能用 extend 加新键（RangeQuerySchema 全靠这条扩展）');
});
