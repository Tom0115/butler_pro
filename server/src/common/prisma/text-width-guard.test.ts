import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CUSTOMER_TEXT_LIMITS, TEXT_LIMITS, USER_NAME_MAX } from '@butler/api-contracts';

interface VarCharColumn {
  model: string;
  table: string;
  field: string;
  width: number;
}

const schemaDir = join(__dirname, '../../../prisma/schema');

const columns: VarCharColumn[] = [];
for (const file of readdirSync(schemaDir).filter((f) => f.endsWith('.prisma'))) {
  const lines = readFileSync(join(schemaDir, file), 'utf8').split(/\r?\n/);
  const tableByModel = new Map<string, string>();
  const fields: Array<{ model: string; field: string; width: number }> = [];
  let model = '';
  for (const line of lines) {
    const modelMatch = line.match(/^model (\w+)/);
    if (modelMatch) {
      model = modelMatch[1];
      if (!tableByModel.has(model)) tableByModel.set(model, model);
      continue;
    }
    const mapMatch = line.match(/^\s*@@map\("(.+)"\)/);
    if (mapMatch && model) tableByModel.set(model, mapMatch[1]);
    const fieldMatch = line.match(/^\s{2}(\w+)\s+String\S*\s+.*@db\.VarChar\((\d+)\)/);
    if (fieldMatch && model) {
      fields.push({ model, field: fieldMatch[1], width: Number(fieldMatch[2]) });
    }
  }
  for (const f of fields) {
    columns.push({
      model: f.model,
      table: tableByModel.get(f.model) ?? f.model,
      field: f.field,
      width: f.width,
    });
  }
}

const byTableField = (t: string, f: string): VarCharColumn | undefined =>
  columns.find((c) => c.table === t && c.field === f);

const REMARK_200 = [
  'brands',
  'users',
  'customers',
  'inventory_records',
  'sales_order_items',
  'sale_return_items',
];
const REMARK_500 = ['products', 'sales_orders', 'sale_return_orders'];

test('TEXT_LIMITS ↔ VarChar 显式映射（17 条）', () => {
  const pairs: Array<[model: string, field: string, limit: number]> = [
    ['Brand', 'name', TEXT_LIMITS.brandName],
    ['Category', 'name', TEXT_LIMITS.categoryName],
    ['Unit', 'name', TEXT_LIMITS.unitName],
    ['Product', 'code', TEXT_LIMITS.productCode],
    ['Product', 'name', TEXT_LIMITS.productName],
    ['Product', 'spec', TEXT_LIMITS.spec],
    ['Customer', 'name', CUSTOMER_TEXT_LIMITS.name],
    ['Customer', 'contact', CUSTOMER_TEXT_LIMITS.contact],
    ['Customer', 'phone', CUSTOMER_TEXT_LIMITS.phone],
    ['Customer', 'address', CUSTOMER_TEXT_LIMITS.address],
    ['Customer', 'email', CUSTOMER_TEXT_LIMITS.email],
    ['Customer', 'wechat', CUSTOMER_TEXT_LIMITS.wechat],
    ['Customer', 'taxNo', CUSTOMER_TEXT_LIMITS.taxNo],
    ['Customer', 'bankName', CUSTOMER_TEXT_LIMITS.bankName],
    ['Customer', 'bankAccount', CUSTOMER_TEXT_LIMITS.bankAccount],
    ['User', 'username', TEXT_LIMITS.username],
    ['User', 'name', USER_NAME_MAX],
  ];
  for (const [model, field, limit] of pairs) {
    const col = columns.find((c) => c.model === model && c.field === field);
    assert.ok(col, `schema 缺少 ${model}.${field} 的 VarChar 列`);
    assert.equal(col.width, limit, `${model}.${field} 宽度 ${col.width} ≠ TEXT_LIMITS ${limit}`);
  }
});

test('remark 宽度归属表（200 族 / 500 族）', () => {
  for (const t of REMARK_200) {
    const col = byTableField(t, 'remark');
    assert.ok(col, `schema 缺少 ${t}.remark`);
    assert.equal(col.width, TEXT_LIMITS.remark, `${t}.remark 宽度 ${col.width} ≠ TEXT_LIMITS.remark`);
  }
  for (const t of REMARK_500) {
    const col = byTableField(t, 'remark');
    assert.ok(col, `schema 缺少 ${t}.remark`);
    assert.equal(
      col.width,
      TEXT_LIMITS.longRemark,
      `${t}.remark 宽度 ${col.width} ≠ TEXT_LIMITS.longRemark`,
    );
  }
});

test('remark VarChar 列清单封闭（恰好 9 张，新增须登记归属表）', () => {
  const remarkCols = columns.filter((c) => c.field === 'remark');
  const expected = new Set([...REMARK_200, ...REMARK_500].map((t) => `${t}.remark`));
  const actual = new Set(remarkCols.map((c) => `${c.table}.remark`));
  assert.equal(remarkCols.length, expected.size, `remark 列数 ${remarkCols.length} ≠ ${expected.size}`);
  for (const key of expected) {
    assert.ok(actual.has(key), `缺 ${key}`);
  }
  for (const key of actual) {
    assert.ok(expected.has(key), `多余 ${key}`);
  }
});
