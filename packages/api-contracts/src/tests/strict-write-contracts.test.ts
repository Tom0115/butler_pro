import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { z } from 'zod';
import * as contracts from '../index.js';
import { SaleItemInputSchema } from '../sales/sales-common.js';
import { ImportOptionsInputSchema } from '../product/import/options.js';
import { isSchema } from './schema-collect.helper.js';

const WRITE_ACTION =
  /(Create|Update|Delete|Cancel|Batch|Ensure|ResetPassword|ToggleStatus|ChangePassword|Login|Adjust|Validate|Commit)/i;

const NOT_YET_STRICT = new Set<string>([
  '/product/delete',
  '/product/batch-category',
  '/product/batch-status',
  '/product/batch-delete',
  '/product/brand/create',
  '/product/brand/update',
  '/product/brand/delete',
  '/product/brand/batch-delete',
  '/product/brand/batch-status',
  '/product/unit/create',
  '/product/unit/update',
  '/product/unit/delete',
  '/product/unit/batch-delete',
  '/product/unit/batch-status',
  '/product/category/create',
  '/product/category/update',
  '/product/category/delete',
  '/customer/create',
  '/customer/update',
  '/customer/delete',
  '/customer/ensure',
  '/customer/batch-delete',
  '/customer/batch-status',
  '/system/user/create',
  '/system/user/update',
  '/system/user/reset-password',
  '/system/user/toggle-status',
  '/auth/login',
  '/auth/change-password',
  '/inventory/adjust/create',
  '/sale/create',
  '/sale/update',
  '/sale/cancel',
  '/sale/return/create',
  '/sale/return/update',
  '/sale/return/cancel',
  '/product/import/validate',
  '/product/import/commit',
  'nested:saleItems',
  'nested:importOptions',
]);

interface EndpointLike {
  method: string;
  path: string;
  bodySchema?: unknown;
}

function collectWriteBodies(root: unknown, out: Map<string, z.ZodType>, key = '', depth = 0): void {
  if (root == null || depth > 3 || typeof root !== 'object') return;
  const endpoint = root as Partial<EndpointLike>;
  if (typeof endpoint.method === 'string' && typeof endpoint.path === 'string') {
    if (WRITE_ACTION.test(key) && isSchema(endpoint.bodySchema)) {
      out.set(endpoint.path, endpoint.bodySchema);
    }
    return;
  }
  for (const [k, v] of Object.entries(root)) collectWriteBodies(v, out, k, depth + 1);
}

function isStrict(schema: z.ZodType): boolean {
  const result = schema.safeParse({ __strictProbeUnknownField: 1 });
  return !result.success && result.error.issues.some((issue) => issue.code === 'unrecognized_keys');
}

const WRITE_ENDPOINTS = new Map<string, z.ZodType>();
collectWriteBodies(contracts, WRITE_ENDPOINTS);

const NESTED_WRITE_BODIES = new Map<string, z.ZodType>([
  ['nested:saleItems', SaleItemInputSchema],
  ['nested:importOptions', ImportOptionsInputSchema],
]);

test('写端点扫描：数量达到下限（收集器失效时本测试先红）', () => {
  assert.ok(WRITE_ENDPOINTS.size >= 41, `只收集到 ${WRITE_ENDPOINTS.size} 个写端点，收集器或写端点命名可能失效`);
  assert.equal(NESTED_WRITE_BODIES.size, 2);
});

test('写端点 body 必须是 strictObject：未知字段必须产生 unrecognized_keys', () => {
  const offenders: string[] = [];
  for (const [path, schema] of WRITE_ENDPOINTS) {
    if (NOT_YET_STRICT.has(path)) continue;
    if (!isStrict(schema)) offenders.push(path);
  }
  assert.deepEqual(offenders, [], `以下写端点仍是 strip 契约（未知字段会被静默丢弃）：\n${offenders.join('\n')}`);
});

test('嵌套写对象（明细行/导入选项）同样必须 strict', () => {
  const offenders: string[] = [];
  for (const [id, schema] of NESTED_WRITE_BODIES) {
    if (NOT_YET_STRICT.has(id)) continue;
    if (!isStrict(schema)) offenders.push(id);
  }
  assert.deepEqual(offenders, []);
});

test('NOT_YET_STRICT 与实际一致：已收紧必须从清单删除、条目必须仍存在', () => {
  const conflicts: string[] = [];
  for (const id of NOT_YET_STRICT) {
    const schema = WRITE_ENDPOINTS.get(id) ?? NESTED_WRITE_BODIES.get(id);
    if (!schema) {
      conflicts.push(`${id}: 清单条目已不存在（端点改名/删除后请同步）`);
      continue;
    }
    if (isStrict(schema)) conflicts.push(`${id}: 已收紧，请从 NOT_YET_STRICT 删除`);
  }
  assert.deepEqual(conflicts, [], conflicts.join('\n'));
});
