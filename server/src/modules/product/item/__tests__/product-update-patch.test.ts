import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCT_STATUS } from '@butler/api-contracts';
import type { ProductUpdateDto } from '@butler/api-contracts';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import { toProductData, type ProductEditableInput } from '../product-shared.js';
import {
  collectProductChanges,
  mergeProductPatch,
  type ProductUpdateBefore,
  type ProductWriteData,
} from '../product-update-patch.js';

const baseInput = (over: Partial<ProductEditableInput> = {}): ProductEditableInput => ({
  code: 'T2001',
  name: '得力 A4 复印纸',
  aliases: [],
  spec: null,
  categoryId: null,
  brandId: null,
  unitId: 1,
  salePrice: '19.90',
  minStock: null,
  maxStock: null,
  status: PRODUCT_STATUS.ENABLED,
  remark: null,
  ...over,
});

const baseWrite = (over: Partial<ProductEditableInput> = {}): ProductWriteData =>
  toProductData(baseInput(over)) as ProductWriteData;

const beforeRow = (over: Partial<ProductUpdateBefore> = {}): ProductUpdateBefore => {
  const aliases = over.aliases ? over.aliases.split(',') : [];
  const w = toProductData(baseInput({ aliases }));
  return {
    code: w.code,
    name: w.name,
    salePrice: new Prisma.Decimal('19.90'),
    purchasePrice: new Prisma.Decimal('12.00'),
    status: PRODUCT_STATUS.ENABLED,
    unitId: 1n,
    brandId: null,
    spec: null,
    aliases: null,
    categoryId: null,
    minStock: null,
    maxStock: null,
    remark: null,
    searchText: w.searchText,
    dupKey: w.dupKey,
    nameNorm: w.nameNorm,
    specNorm: w.specNorm,
    ...over,
  };
};

const dto = (over: Partial<ProductUpdateDto> = {}): ProductUpdateDto =>
  ({ id: '42', version: 3, ...over }) as ProductUpdateDto;

describe('mergeProductPatch · 三态合并', () => {
  it('全部缺省：逐字段保留 before（aliases 由逗号串拆回数组）', () => {
    const out = mergeProductPatch(beforeRow(), dto());
    assert.deepEqual(out, { ...baseInput(), salePrice: '19.9' });
  });

  it('显式 null 覆盖 before 的非空值（清空）', () => {
    const out = mergeProductPatch(beforeRow({ brandId: 7n, categoryId: 3n }), dto({ brandId: null }));
    assert.equal(out.brandId, null);
    assert.equal(out.categoryId, 3);
  });

  it('aliases 传空数组就是清空（不是「不改」）', () => {
    const out = mergeProductPatch(beforeRow({ aliases: '甲,乙' }), dto({ aliases: [] }));
    assert.deepEqual(out.aliases, []);
  });

  it('before 里的 Decimal 金额被转成字符串，且 dto 值优先', () => {
    const out = mergeProductPatch(
      beforeRow({ minStock: new Prisma.Decimal('5.00'), salePrice: new Prisma.Decimal('19.90') }),
      dto({ minStock: '8' }),
    );
    assert.equal(out.minStock, '8');
    assert.equal(out.salePrice, '19.9');
  });
});

describe('collectProductChanges · 差量判定', () => {
  it('完全一致 → 不写库、changed 为空', () => {
    const { data, changed } = collectProductChanges(baseWrite(), beforeRow());
    assert.deepEqual(data, {});
    assert.deepEqual(changed, []);
  });

  it('金额数值相等（19.90 vs 19.9）不算变更', () => {
    const { changed } = collectProductChanges(
      baseWrite({ salePrice: '19.90' }),
      beforeRow({ salePrice: new Prisma.Decimal('19.9') }),
    );
    assert.deepEqual(changed, []);
  });

  it('售价真变：data 与 changed 只含 salePrice', () => {
    const { data, changed } = collectProductChanges(baseWrite({ salePrice: '21' }), beforeRow());
    assert.deepEqual(data, { salePrice: '21.00' });
    assert.deepEqual(changed, ['salePrice']);
  });

  it('purchasePrice 缺省：永不参与比较', () => {
    const { changed } = collectProductChanges(baseWrite(), beforeRow());
    assert.ok(!changed.includes('purchasePrice'));
  });

  it('purchasePrice 显式 null 且 before 有值：记为 purchasePrice 变更', () => {
    const write = { ...baseWrite(), purchasePrice: null };
    const { data, changed } = collectProductChanges(write, beforeRow());
    assert.deepEqual(data, { purchasePrice: null });
    assert.deepEqual(changed, ['purchasePrice']);
  });

  it('别名仅顺序不同不算变更，集合变化才算', () => {
    const write = baseWrite({ aliases: ['乙', '甲'] });
    const { data, changed } = collectProductChanges(write, beforeRow({ aliases: '甲,乙' }));
    assert.deepEqual(changed, []);
    assert.ok(!('aliases' in data));

    const change = collectProductChanges(
      baseWrite({ aliases: ['甲', '丙'] }),
      beforeRow({ aliases: '甲,乙' }),
    );
    assert.ok(change.changed.includes('aliases'));
    assert.ok(change.changed.includes('searchText'));
  });

  it('purchasePrice 两边都为 null：不记为变更', () => {
    const write = { ...baseWrite(), purchasePrice: null };
    const { changed } = collectProductChanges(write, beforeRow({ purchasePrice: null }));
    assert.deepEqual(changed, []);
  });

  it('id 用 BigInt 比较：5 与 5n 相等，不比字符串', () => {
    const { changed } = collectProductChanges(
      baseWrite({ categoryId: 5 }),
      beforeRow({ categoryId: 5n }),
    );
    assert.deepEqual(changed, []);
  });

  it('id 真不同：记 categoryId 变更', () => {
    const { data, changed } = collectProductChanges(
      baseWrite({ categoryId: 6 }),
      beforeRow({ categoryId: 5n }),
    );
    assert.deepEqual(data, { categoryId: 6 });
    assert.deepEqual(changed, ['categoryId']);
  });

  it('只有派生列差异：changed 依次为 searchText/dupKey/nameNorm/specNorm', () => {
    const stale = beforeRow({
      searchText: 'stale-s',
      dupKey: 'stale-d',
      nameNorm: 'stale-n',
      specNorm: 'stale-p',
    });
    const { changed, data } = collectProductChanges(baseWrite(), stale);
    assert.deepEqual(changed, ['searchText', 'dupKey', 'nameNorm', 'specNorm']);
    assert.deepEqual(Object.keys(data), ['searchText', 'dupKey', 'nameNorm', 'specNorm']);
  });

  it('changed 顺序契约：文本 → id → 金额 → purchasePrice（派生列已对齐，不出现）', () => {
    const target = baseInput({ name: '得力 A4 复印纸 80g' });
    const w = toProductData(target);
    const before = beforeRow({
      searchText: w.searchText,
      dupKey: w.dupKey,
      nameNorm: w.nameNorm,
      specNorm: w.specNorm,
      categoryId: 5n,
    });
    const write: ProductWriteData = { ...w, categoryId: 6, salePrice: '21.00', purchasePrice: null };
    const { changed } = collectProductChanges(write, before);
    assert.deepEqual(changed, ['name', 'categoryId', 'salePrice', 'purchasePrice']);
  });
});
