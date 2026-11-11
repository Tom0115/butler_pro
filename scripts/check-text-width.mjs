import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const limitsSrc = readFileSync(join(root, 'packages/api-contracts/src/core/text-limits.ts'), 'utf8');
const block = limitsSrc.match(/export const TEXT_LIMITS = \{([\s\S]*?)\} as const;/);
if (!block) {
  console.error('[check-text-width] 无法解析 TEXT_LIMITS');
  process.exit(1);
}
const limits = {};
for (const m of block[1].matchAll(/(\w+):\s*(\d+)/g)) limits[m[1]] = Number(m[2]);

const schemaDir = join(root, 'server/prisma/schema');
const cols = new Map();
for (const file of readdirSync(schemaDir).filter((n) => n.endsWith('.prisma'))) {
  const src = readFileSync(join(schemaDir, file), 'utf8');
  const models = [];
  let cur = null;
  for (const line of src.split(/\r?\n/)) {
    const start = line.match(/^model\s+(\w+)\s*\{/);
    if (start) {
      cur = { name: start[1], table: null, fields: [] };
      models.push(cur);
      continue;
    }
    if (cur && line.trim() === '}') {
      cur = null;
      continue;
    }
    if (!cur) continue;
    const map = line.match(/@@map\("([^"]+)"\)/);
    if (map) {
      cur.table = map[1];
      continue;
    }
    const field = line.match(/^\s*(\w+)\s+\w+\??\s+(.*)$/);
    if (!field) continue;
    const vc = field[2].match(/@db\.VarChar\((\d+)\)/);
    if (!vc) continue;
    const cm = field[2].match(/@map\("([^"]+)"\)/);
    cur.fields.push({ col: cm ? cm[1] : field[1], width: Number(vc[1]) });
  }
  for (const model of models) {
    const table = model.table ?? model.name;
    for (const f of model.fields) cols.set(`${table}.${f.col}`, f.width);
  }
}

const SOURCE = [
  ['units', 'name', 'unitName'],
  ['brands', 'name', 'brandName'],
  ['products', 'name', 'productName'],
  ['products', 'spec', 'spec'],
  ['products', 'code', 'productCode'],
  ['categories', 'name', 'categoryName'],
];

const SNAPSHOT = [
  ['sales_order_items', 'unit_name', 'unitName'],
  ['sale_return_items', 'unit_name', 'unitName'],
  ['purchase_items', 'unit_name', 'unitName'],
  ['sales_order_items', 'brand_name', 'brandName'],
  ['sale_return_items', 'brand_name', 'brandName'],
  ['purchase_items', 'brand_name', 'brandName'],
  ['sales_order_items', 'product_name', 'productName'],
  ['sale_return_items', 'product_name', 'productName'],
  ['purchase_items', 'product_name', 'productName'],
  ['sales_order_items', 'spec', 'spec'],
  ['sale_return_items', 'spec', 'spec'],
  ['purchase_items', 'spec', 'spec'],
  ['sales_order_items', 'product_code', 'productCode'],
  ['sale_return_items', 'product_code', 'productCode'],
  ['purchase_items', 'product_code', 'productCode'],
];

const errors = [];
let checked = 0;
for (const [label, list] of [['源列', SOURCE], ['快照列', SNAPSHOT]]) {
  for (const [table, col, key] of list) {
    const width = cols.get(`${table}.${col}`);
    if (width === undefined) {
      errors.push(`${label} ${table}.${col} 未在 Prisma schema 找到 VarChar 列`);
      continue;
    }
    const limit = limits[key];
    if (limit === undefined) {
      errors.push(`TEXT_LIMITS 缺少 ${key}`);
      continue;
    }
    if (width < limit) errors.push(`${label} ${table}.${col} VarChar(${width}) < ${key}=${limit}`);
    checked++;
  }
}

if (errors.length) {
  console.error('[check-text-width] 文本列宽度与 TEXT_LIMITS 漂移：');
  for (const e of errors) console.error(` - ${e}`);
  process.exit(1);
}
console.log(`[check-text-width] OK — ${checked} 个文本列宽度与 TEXT_LIMITS 一致`);
