import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ProductImportValidateService } from '../product-import-validate.service.js';
import type { PrismaService } from '../../../../common/prisma/prisma.service.js';

const row = (code: string, name: string, rowNo: number) => ({
  row: rowNo,
  code,
  name,
  aliases: '',
  categoryPath: '',
  brandName: '',
  spec: '',
  unitName: '箱',
  salePrice: '1',
  initialQty: '1',
});

function build(): ProductImportValidateService {
  const prisma = {
    category: { findMany: async () => [] },
    unit: { findMany: async () => [{ id: 1n, name: '箱', status: 'enabled' }] },
    $queryRaw: async () => [
      { kind: 'unit', id: 1n, name: '箱', parentId: null, status: 'enabled' },
    ],
  } as unknown as PrismaService;
  return new ProductImportValidateService(prisma);
}

describe('ProductImportValidateService · 文件内重复判定不连坐', () => {
  it('同名前一行引用无效时，后一行仍为 valid', async () => {
    const service = build();
    const res = await service.validate({
      rows: [
        { ...row('', '同名导入品', 2), unitName: '不存在的单位' },
        row('', '同名导入品', 3),
      ],
      options: { duplicatePolicy: 'error' },
    });

    assert.equal(res.rows[0].status, 'error');
    assert.equal(res.rows[1].status, 'valid');
    assert.ok(!res.rows[1].issues.some((i) => i.code === 'PRODUCT_IMPORT_DUP_IN_FILE'));
  });

  it('同编码前一行引用无效时，后一行仍为 valid', async () => {
    const service = build();
    const res = await service.validate({
      rows: [
        { ...row('A-1', '编码导入甲', 2), unitName: '不存在的单位' },
        row('A-1', '编码导入乙', 3),
      ],
      options: { duplicatePolicy: 'error' },
    });

    assert.equal(res.rows[0].status, 'error');
    assert.equal(res.rows[1].status, 'valid');
    assert.ok(!res.rows[1].issues.some((i) => i.code === 'PRODUCT_CODE_EXISTS'));
  });

  it('两行均有效且同名前缀时 error 策略整组报文件内重复', async () => {
    const service = build();
    const res = await service.validate({
      rows: [row('', '重复导入品', 2), row('', '重复导入品', 3)],
      options: { duplicatePolicy: 'error' },
    });

    assert.equal(res.rows[0].status, 'error');
    assert.equal(res.rows[1].status, 'error');
    assert.ok(res.rows[0].issues.some((i) => i.code === 'PRODUCT_IMPORT_DUP_IN_FILE'));
    assert.ok(res.rows[1].issues.some((i) => i.code === 'PRODUCT_IMPORT_DUP_IN_FILE'));
  });
});
