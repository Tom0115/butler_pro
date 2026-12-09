// 批量结果契约护栏（2026-12-09）：形状骨架由 core makeBatchDeleteResult/makeBatchStatusResult
// 参数化单源，域内只传词表。本文件四道钉：
// 1. 行为矩阵：core 与 product 两批删 schema 的 skipped 条目逐字段等价（缺任一键双红）；
// 2. 词表子集：core 两值是商品域四值的真子集（前端分组键跨域稳定，backend.md 批删两字段分工条）；
// 3. reasonCode 必填：运行时缺键双红 + 类型层 @ts-expect-error（曾误标 optional，契约弱于生产者恒赋值）；
// 4. 源码扫描（仿 field-primitive-guard）：非 core 禁止手写 skip 条目形状与结果壳，散写必漂移（坑 94 同构）。
// 扫描根写错会退化成空集恒通过——SOURCE_FILES_MIN 是这条假绿的防线（同坑 105）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BATCH_DELETE_SKIP_REASONS,
  BatchDeleteResultSchema,
  makeBatchDeleteResult,
  makeBatchStatusResult,
  type BatchDeleteResult,
} from '../core/batch-result.js';
import { PRODUCT_BATCH_DELETE_SKIP_REASONS } from '../product/constants.js';
import { ProductBatchDeleteResultSchema } from '../product/save.js';

const baseEntry = { id: '8', name: '箱', reason: '已被商品引用', reasonCode: 'referenced' };

const deleteSchemas = [BatchDeleteResultSchema, ProductBatchDeleteResultSchema] as const;

test('两域批删结果 skipped 条目逐字段等价：缺任一键两侧同红', () => {
  for (const schema of deleteSchemas) {
    assert.equal(schema.safeParse({ deleted: 1, skipped: [baseEntry] }).success, true);
    const keys = ['id', 'name', 'reason', 'reasonCode'] as const;
    for (const key of keys) {
      const entry: Record<string, unknown> = { ...baseEntry };
      delete entry[key];
      assert.equal(
        schema.safeParse({ deleted: 1, skipped: [entry] }).success,
        false,
        `缺 ${key} 两侧都应拒`,
      );
    }
  }
});

test('core 跳过词表是商品域词表真子集', () => {
  for (const code of BATCH_DELETE_SKIP_REASONS) {
    assert.ok(PRODUCT_BATCH_DELETE_SKIP_REASONS.includes(code), `${code} 不在商品域词表中`);
  }
  assert.ok(PRODUCT_BATCH_DELETE_SKIP_REASONS.length > BATCH_DELETE_SKIP_REASONS.length);
});

test('词表封闭边界：商品域专属码 has_stock core 拒、product 收', () => {
  for (const schema of deleteSchemas) {
    const result = schema.safeParse({
      deleted: 0,
      skipped: [{ ...baseEntry, reasonCode: 'has_stock' }],
    });
    assert.equal(result.success, schema === ProductBatchDeleteResultSchema);
  }
});

test('makeBatchStatusResult 词表透传：传什么收什么', () => {
  const schema = makeBatchStatusResult(['already', 'missing'] as const);
  assert.equal(schema.safeParse({ updated: 1, skipped: [{ id: '2', reason: 'already' }] }).success, true);
  assert.equal(schema.safeParse({ updated: 0, skipped: [{ id: '2', reason: 'locked' }] }).success, false);
});

test('makeBatchDeleteResult 词表透传 + reasonCode 缺键运行时拒', () => {
  const schema = makeBatchDeleteResult(['missing'] as const);
  const entry: Record<string, unknown> = { ...baseEntry, reasonCode: 'missing' };
  assert.equal(schema.safeParse({ deleted: 0, skipped: [entry] }).success, true);
  delete entry.reasonCode;
  assert.equal(schema.safeParse({ deleted: 0, skipped: [entry] }).success, false);
});

test('reasonCode 类型层必填（收紧后被放松必须显式翻红此处）', () => {
  const entry: BatchDeleteResult['skipped'][number] = {
    id: '1',
    name: 'x',
    reason: 'y',
    reasonCode: 'missing',
  };
  assert.equal(entry.reasonCode, 'missing');
  // @ts-expect-error reasonCode 必填（2026-12-09 收紧，全部生产者恒赋值）
  const missingCode: BatchDeleteResult['skipped'][number] = { id: '1', name: 'x', reason: 'y' };
  assert.equal(missingCode.reasonCode, undefined);
});

const SOURCE_FILES_MIN = 20;
const SKIP_DIRS = new Set(['tests', 'core']);

function sourceFiles(): string[] {
  const srcDir = fileURLToPath(new URL('../', import.meta.url));
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : walk(p);
      return p.endsWith('.ts') && !p.endsWith('.test.ts') ? [p] : [];
    });
  return walk(srcDir);
}

interface Hit {
  rel: string;
  line: number;
  text: string;
}

function occurrences(re: RegExp): Hit[] {
  const srcDir = fileURLToPath(new URL('../', import.meta.url));
  const out: Hit[] = [];
  for (const file of sourceFiles()) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (re.test(line)) {
        out.push({
          rel: path.relative(srcDir, file).split(path.sep).join('/'),
          line: i + 1,
          text: line.trim().slice(0, 120),
        });
      }
    });
  }
  return out;
}

test('扫描根正确：至少收集到 src 下全部域文件', () => {
  assert.ok(
    sourceFiles().length >= SOURCE_FILES_MIN,
    `只收集到 ${sourceFiles().length} 个源文件（期望 ≥ ${SOURCE_FILES_MIN}）——扫描根疑似指错`,
  );
});

test('禁止非 core 手写批量结果形状（走 makeBatchDeleteResult / makeBatchStatusResult）', () => {
  const hits = occurrences(/\breasonCode\s*:\s*z\.enum|\b(?:deleted|updated)\s*:\s*countField/);
  assert.deepEqual(
    hits,
    [],
    `以下位置手写批量结果形状，请改用 core/batch-result 的参数化工厂（只传词表）：\n${hits
      .map((h) => `${h.rel}:${h.line}: ${h.text}`)
      .join('\n')}`,
  );
});
