import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { z } from 'zod';
import * as contracts from '../index.js';
import { FINAL_PRICE_ABOVE_PRE_MESSAGE, SALE_ITEM_KIND, SaleItemInputSchema } from '../sales/sales-common.js';
import { SalesCreateSchema } from '../sales/sales.js';
import { ImportOptionsInputSchema } from '../product/import/options.js';
import { validationSummary } from '../core/validation.js';
import { isSchema } from './schema-collect.helper.js';

const WRITE_ACTION =
  /(Create|Update|Delete|Cancel|Batch|Ensure|ResetPassword|ToggleStatus|ChangePassword|Login|Adjust|Validate|Commit)/i;

const NOT_YET_STRICT = new Set<string>([]);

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

interface DiscriminatedUnionDefLike {
  type?: string;
  discriminator?: string;
  options?: z.ZodType[];
}

function isStrict(schema: z.ZodType): boolean {
  const def = (schema as unknown as { _zod?: { def?: DiscriminatedUnionDefLike } })._zod?.def;
  if (def?.type === 'union' && typeof def.discriminator === 'string' && Array.isArray(def.options) && def.options.length > 0) {
    return def.options.every((option) => isStrict(option));
  }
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

test('单据明细行未知键：报错字段保留数组下标（items.0.bogus）', () => {
  const result = SalesCreateSchema.safeParse({
    saleDate: '2026-12-01',
    items: [
      { kind: SALE_ITEM_KIND.STANDARD, productId: '1', qty: '1', preDiscountUnitPrice: '10', finalUnitPrice: '10', bogus: 1 },
    ],
  });
  assert.ok(!result.success);
  const summary = validationSummary(result.error);
  assert.ok(
    summary.details.some((d) => d.field === 'items.0.bogus' && d.message === '出现未知字段：bogus'),
    JSON.stringify(summary.details),
  );
});

test('单据明细行分支互斥：标准品禁传快照字段，自定义品禁传 productId', () => {
  const stdWithSnapshot = SalesCreateSchema.safeParse({
    saleDate: '2026-12-01',
    items: [
      { kind: SALE_ITEM_KIND.STANDARD, productId: '1', name: '篡改名', unit: '箱', spec: '大号', qty: '1', preDiscountUnitPrice: '10', finalUnitPrice: '10' },
    ],
  });
  assert.ok(!stdWithSnapshot.success);
  const stdDetails = validationSummary(stdWithSnapshot.error).details;
  assert.ok(stdDetails.some((d) => d.field === 'items.0.name'), JSON.stringify(stdDetails));
  assert.ok(stdDetails.some((d) => d.field === 'items.0.unit'), JSON.stringify(stdDetails));
  assert.ok(stdDetails.some((d) => d.field === 'items.0.spec'), JSON.stringify(stdDetails));

  const customWithProductId = SalesCreateSchema.safeParse({
    saleDate: '2026-12-01',
    items: [
      { kind: SALE_ITEM_KIND.CUSTOM, productId: '1', name: '手工品', unit: '个', qty: '1', preDiscountUnitPrice: '10', finalUnitPrice: '10' },
    ],
  });
  assert.ok(!customWithProductId.success);
  const customDetails = validationSummary(customWithProductId.error).details;
  assert.ok(customDetails.some((d) => d.field === 'items.0.productId'), JSON.stringify(customDetails));
});

test('单据明细行价格关系：折后单价高于折前单价拒收并定位字段，垃圾金额文本不抛异常', () => {
  const stdAbove = SalesCreateSchema.safeParse({
    saleDate: '2026-12-01',
    items: [
      { kind: SALE_ITEM_KIND.STANDARD, productId: '1', qty: '1', preDiscountUnitPrice: '100', finalUnitPrice: '120' },
    ],
  });
  assert.ok(!stdAbove.success);
  const stdDetails = validationSummary(stdAbove.error).details;
  assert.ok(
    stdDetails.some((d) => d.field === 'items.0.finalUnitPrice' && d.message === FINAL_PRICE_ABOVE_PRE_MESSAGE),
    JSON.stringify(stdDetails),
  );

  const customAbove = SalesCreateSchema.safeParse({
    saleDate: '2026-12-01',
    items: [
      { kind: SALE_ITEM_KIND.CUSTOM, name: '运费', unit: '次', qty: '1', preDiscountUnitPrice: '10', finalUnitPrice: '10.01' },
    ],
  });
  assert.ok(!customAbove.success);

  const zeroGift = SalesCreateSchema.safeParse({
    saleDate: '2026-12-01',
    items: [
      { kind: SALE_ITEM_KIND.STANDARD, productId: '1', qty: '1', preDiscountUnitPrice: '100', discountRate: '0', finalUnitPrice: '0' },
    ],
  });
  assert.equal(zeroGift.success, true);

  const garbage = SalesCreateSchema.safeParse({
    saleDate: '2026-12-01',
    items: [
      { kind: SALE_ITEM_KIND.STANDARD, productId: '1', qty: '1', preDiscountUnitPrice: 'abc', finalUnitPrice: 'xyz' },
    ],
  });
  assert.equal(garbage.success, false);
});
