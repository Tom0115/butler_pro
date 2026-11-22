import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as generated from '../../generated/prisma-client/client.js';
import { MONEY_MAX_TEXT, QUANTITY_MAX_TEXT, RATE_MAX_TEXT } from '@butler/money-kernel';
import {
  BRAND_STATUS,
  CUSTOMER_STATUS,
  PRICE_TARGET,
  PRODUCT_STATUS,
  SALE_RETURN_STATUS,
  SALES_ORDER_STATUS,
  SETTLEMENT,
  UNIT_STATUS,
  USER_STATUS,
} from '@butler/api-contracts';

type EnumValues = Record<string, string>;

const pairs: Array<[label: string, prisma: EnumValues, contract: EnumValues]> = [
  ['BrandStatus', generated.BrandStatus, BRAND_STATUS],
  ['UnitStatus', generated.UnitStatus, UNIT_STATUS],
  ['ProductStatus', generated.ProductStatus, PRODUCT_STATUS],
  ['UserStatus', generated.UserStatus, USER_STATUS],
  ['CustomerStatus', generated.CustomerStatus, CUSTOMER_STATUS],
  ['SalesOrderStatus', generated.SalesOrderStatus, SALES_ORDER_STATUS],
  ['SaleReturnStatus', generated.SaleReturnStatus, SALE_RETURN_STATUS],
  ['PriceTarget', generated.PriceTarget, PRICE_TARGET],
  ['SettlementType', generated.SettlementType, SETTLEMENT],
];

const pairedNames = pairs.map(([label]) => label);

const sortedValues = (e: EnumValues): string[] => Object.values(e).sort();

test('契约枚举 ↔ prisma 枚举：9 对集合双向相等', () => {
  for (const [label, prismaEnum, contractEnum] of pairs) {
    assert.deepEqual(
      sortedValues(prismaEnum),
      sortedValues(contractEnum),
      `${label} 契约侧与 prisma 侧枚举值集合不一致`,
    );
  }
});

test('generated client 枚举清单封闭（10 个 = 9 对 + SalesInvoiceType）', () => {
  const statusTypeKeys = Object.keys(generated)
    .filter((k) => /Status$|Type$|Target$/.test(k))
    .sort();
  const expected = [...pairedNames, 'SalesInvoiceType'].sort();
  assert.deepEqual(statusTypeKeys, expected);
});

interface DecimalColumn {
  model: string;
  field: string;
  precision: number;
  scale: number;
}

const schemaDir = join(__dirname, '../../../prisma/schema');

const decimalCols: DecimalColumn[] = [];
for (const file of readdirSync(schemaDir).filter((f) => f.endsWith('.prisma'))) {
  let model = '';
  for (const line of readFileSync(join(schemaDir, file), 'utf8').split(/\r?\n/)) {
    const modelMatch = line.match(/^model (\w+)/);
    if (modelMatch) {
      model = modelMatch[1];
      continue;
    }
    const fieldMatch = line.match(/^\s{2}(\w+)\s+Decimal\b.*@db\.Decimal\((\d+),\s*(\d+)\)/);
    if (fieldMatch && model) {
      decimalCols.push({
        model,
        field: fieldMatch[1],
        precision: Number(fieldMatch[2]),
        scale: Number(fieldMatch[3]),
      });
    }
  }
}

test('Decimal 精度两档制：只允许 (12,2) 与 (5,2)，且按字段名归档', () => {
  assert.ok(decimalCols.length > 0, `未从 ${schemaDir} 解析到任何 Decimal 列（解析器失效）`);
  for (const col of decimalCols) {
    const key = `${col.model}.${col.field}`;
    const twoTier = col.precision === 12 && col.scale === 2 ? '12,2' : col.precision === 5 && col.scale === 2 ? '5,2' : null;
    assert.ok(twoTier, `${key} 精度 (${col.precision},${col.scale}) 不在 (12,2)/(5,2) 两档内`);
    const name = col.field.toLowerCase();
    if (name.includes('rate')) {
      assert.equal(twoTier, '5,2', `${key} 是比率列，必须 (5,2)`);
    }
    if (/price|amount|qty|total/.test(name)) {
      assert.equal(twoTier, '12,2', `${key} 是金额/数量列，必须 (12,2)`);
    }
  }
});

const integerDigits = (t: string): number => t.split('.')[0].replace('-', '').length;

test('money-kernel 值域 ↔ Decimal 精度适配', () => {
  assert.equal(
    integerDigits(MONEY_MAX_TEXT),
    10,
    `MONEY_MAX_TEXT 整数位 ${integerDigits(MONEY_MAX_TEXT)} > numeric(12,2) 的 10`,
  );
  assert.equal(
    integerDigits(QUANTITY_MAX_TEXT),
    10,
    `QUANTITY_MAX_TEXT 整数位 ${integerDigits(QUANTITY_MAX_TEXT)} > numeric(12,2) 的 10`,
  );
  assert.ok(
    Number(RATE_MAX_TEXT) <= 999.99,
    `RATE_MAX_TEXT ${RATE_MAX_TEXT} 超出 numeric(5,2) 上界 999.99`,
  );
});
