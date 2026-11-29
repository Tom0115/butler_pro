import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCT_STATUS } from '@butler/api-contracts';
import type { ProductUpdateDto } from '@butler/api-contracts';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import { buildProductSearchText } from '../product-search-text.js';
import { buildProductUpdatePatch, type ProductUpdateBefore } from '../product-diff.js';
import { canonicalSearchText, toProductData, type ProductEditableInput } from '../product-write.js';

const baseInput = (over: Partial<ProductEditableInput> = {}): ProductEditableInput => ({
  code: 'T2001',
  name: '得力 A4 复印纸',
  aliases: [],
  spec: null,
  categoryId: null,
  brandId: null,
  unitId: 1n,
  salePrice: '19.90',
  minStock: null,
  maxStock: null,
  status: PRODUCT_STATUS.ENABLED,
  remark: null,
  ...over,
});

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

const patch = (b: Partial<ProductUpdateBefore> = {}, d: Partial<ProductUpdateDto> = {}) =>
  buildProductUpdatePatch(beforeRow(b), dto(d));

describe('buildProductUpdatePatch · 三态合并', () => {
  it('全部缺省：逐字段保留 before（aliases 由逗号串拆回数组），且无变更', () => {
    const out = patch();
    assert.deepEqual(out.input, { ...baseInput(), salePrice: '19.9' });
    assert.deepEqual(out.data, {});
    assert.deepEqual(out.changed, []);
    assert.equal(out.dupKey, toProductData(baseInput()).dupKey);
  });

  it('显式 null 覆盖 before 的非空值（清空）', () => {
    const out = patch({ brandId: 7n, categoryId: 3n }, { brandId: null });
    assert.equal(out.input.brandId, null);
    assert.equal(out.input.categoryId, 3n);
  });

  it('aliases 传空数组就是清空（不是「不改」）', () => {
    const out = patch({ aliases: '甲,乙' }, { aliases: [] });
    assert.deepEqual(out.input.aliases, []);
  });

  it('before 里的 Decimal 金额被转成字符串，且 dto 值优先', () => {
    const out = patch(
      { minStock: new Prisma.Decimal('5.00'), salePrice: new Prisma.Decimal('19.90') },
      { minStock: '8' },
    );
    assert.equal(out.input.minStock, '8');
    assert.equal(out.input.salePrice, '19.9');
  });

  it('spec 显式 null 清空 before 的值（undefined 才是不改）', () => {
    const withSpec = toProductData(baseInput({ spec: 'A4' }));
    const beforeSpec: Partial<ProductUpdateBefore> = {
      spec: 'A4',
      searchText: withSpec.searchText,
      dupKey: withSpec.dupKey,
      specNorm: withSpec.specNorm,
    };

    const kept = patch(beforeSpec, {});
    assert.equal(kept.input.spec, 'A4');
    assert.deepEqual(kept.changed, []);

    const cleared = patch(beforeSpec, { spec: null });
    assert.equal(cleared.input.spec, null);
    assert.deepEqual(cleared.changed, ['spec', 'dupKey', 'specNorm']);
  });

  it('spec 清空且其 token 被名称子串吃掉时 blob 不变：searchText 不进 changed（2026-11-29 子串裁剪）', () => {
    const withUniqueSpec = toProductData(baseInput({ spec: '80g' }));
    const beforeUnique: Partial<ProductUpdateBefore> = {
      spec: '80g',
      searchText: withUniqueSpec.searchText,
      dupKey: withUniqueSpec.dupKey,
      specNorm: withUniqueSpec.specNorm,
    };
    const cleared = patch(beforeUnique, { spec: null });
    assert.deepEqual(cleared.changed, ['spec', 'searchText', 'dupKey', 'specNorm']);
  });

  it('全可空字段显式 null 逐字段清空、必填字段原样保留（三态全字段扫描）', () => {
    const out = patch(
      {
        spec: 'A4',
        remark: '旧备注',
        categoryId: 3n,
        brandId: 7n,
        minStock: new Prisma.Decimal('5'),
        maxStock: new Prisma.Decimal('20'),
      },
      { spec: null, remark: null, categoryId: null, brandId: null, minStock: null, maxStock: null },
    );
    assert.equal(out.input.spec, null);
    assert.equal(out.input.remark, null);
    assert.equal(out.input.categoryId, null);
    assert.equal(out.input.brandId, null);
    assert.equal(out.input.minStock, null);
    assert.equal(out.input.maxStock, null);
    assert.equal(out.input.code, 'T2001');
    assert.equal(out.input.unitId, 1n);
    assert.equal(out.input.status, PRODUCT_STATUS.ENABLED);
  });
});

describe('buildProductUpdatePatch · 差量判定', () => {
  it('完全一致 → 不写库、changed 为空', () => {
    const { data, changed } = patch();
    assert.deepEqual(data, {});
    assert.deepEqual(changed, []);
  });

  it('金额数值相等（19.90 vs 19.9）不算变更', () => {
    const out = patch({ salePrice: new Prisma.Decimal('19.9') }, { salePrice: '19.90' });
    assert.deepEqual(out.changed, []);
  });

  it('库存上下限数值相等不算变更（库 5 vs 归一 5.00，文本不等数值相等）', () => {
    const same = patch(
      { minStock: new Prisma.Decimal('5'), maxStock: new Prisma.Decimal('20') },
      { minStock: '5', maxStock: '20.0' },
    );
    assert.deepEqual(same.changed, []);
    assert.deepEqual(same.data, {});

    const change = patch({ minStock: new Prisma.Decimal('5.00') }, { minStock: '5.5' });
    assert.deepEqual(change.data, { minStock: '5.50' });
    assert.deepEqual(change.changed, ['minStock']);
  });

  it('售价真变：data 与 changed 只含 salePrice', () => {
    const { data, changed } = patch({}, { salePrice: '21' });
    assert.deepEqual(data, { salePrice: '21.00' });
    assert.deepEqual(changed, ['salePrice']);
  });

  it('purchasePrice 缺省：永不参与比较', () => {
    const { data, changed } = patch();
    assert.ok(!('purchasePrice' in data));
    assert.ok(!changed.includes('purchasePrice'));
  });

  it('purchasePrice 显式 null 且 before 有值：记为 purchasePrice 变更', () => {
    const { data, changed } = patch({}, { purchasePrice: null });
    assert.deepEqual(data, { purchasePrice: null });
    assert.deepEqual(changed, ['purchasePrice']);
  });

  it('purchasePrice 显式新值与 before 不同：写规范化金额', () => {
    const { data, changed } = patch({}, { purchasePrice: '15' });
    assert.deepEqual(data, { purchasePrice: '15.00' });
    assert.deepEqual(changed, ['purchasePrice']);
  });

  it('purchasePrice 两边都为 null：不记为变更', () => {
    const { changed } = patch({ purchasePrice: null }, { purchasePrice: null });
    assert.deepEqual(changed, []);
  });

  it('别名仅顺序不同不算变更，集合变化才算（并带上派生 searchText）', () => {
    const same = patch({ aliases: '甲,乙' }, { aliases: ['乙', '甲'] });
    assert.deepEqual(same.changed, []);
    assert.ok(!('aliases' in same.data));

    const change = patch({ aliases: '甲,乙' }, { aliases: ['甲', '丙'] });
    assert.ok(change.changed.includes('aliases'));
    assert.ok(change.changed.includes('searchText'));
  });

  it('id 用 BigInt 比较：5 与 5n 相等；真不同才记变更', () => {
    const equal = patch({ categoryId: 5n }, { categoryId: '5' });
    assert.deepEqual(equal.changed, []);

    const change = patch({ categoryId: 5n }, { categoryId: '6' });
    assert.deepEqual(change.data, { categoryId: 6n });
    assert.deepEqual(change.changed, ['categoryId']);
  });

  it('只有派生列差异：changed 依次为 searchText/dupKey/nameNorm/specNorm', () => {
    const { changed, data } = patch({
      searchText: 'stale-s',
      dupKey: 'stale-d',
      nameNorm: 'stale-n',
      specNorm: 'stale-p',
    });
    assert.deepEqual(changed, ['searchText', 'dupKey', 'nameNorm', 'specNorm']);
    assert.deepEqual(Object.keys(data), ['searchText', 'dupKey', 'nameNorm', 'specNorm']);
  });

  it('changed 顺序契约：文本 → id → 金额 → purchasePrice（派生列已对齐时不出现）', () => {
    const target = baseInput({ name: '得力 A4 复印纸 80g' });
    const w = toProductData(target);
    const before = beforeRow({
      searchText: w.searchText,
      dupKey: w.dupKey,
      nameNorm: w.nameNorm,
      specNorm: w.specNorm,
      categoryId: 5n,
    });
    const out = buildProductUpdatePatch(before, dto({ name: target.name, categoryId: '6', salePrice: '21', purchasePrice: null }));
    assert.deepEqual(out.changed, ['name', 'categoryId', 'salePrice', 'purchasePrice']);
  });

  it('全字段变更：changed 覆盖全部可比键且按 文本→aliases→id→金额→数量→purchasePrice→派生 顺序', () => {
    const out = patch(
      { categoryId: 5n },
      {
        name: '新名',
        spec: 'A4',
        remark: '备注',
        aliases: ['新别名'],
        categoryId: '6',
        salePrice: '21',
        minStock: '2',
        purchasePrice: '13',
      },
    );
    assert.deepEqual(out.changed, [
      'name',
      'spec',
      'remark',
      'aliases',
      'categoryId',
      'salePrice',
      'minStock',
      'purchasePrice',
      'searchText',
      'dupKey',
      'nameNorm',
      'specNorm',
    ]);
    assert.deepEqual(Object.keys(out.data), out.changed);
  });

  it('legacy searchText（别名乱序旧格式）且只改无关字段：不捎带迁移派生列', () => {
    const legacy = buildProductSearchText({
      name: '得力 A4 复印纸',
      code: 'T2001',
      spec: null,
      aliases: ['甲', '乙'],
    });
    const out = patch({ aliases: '甲,乙', searchText: legacy }, { minStock: '8' });
    assert.deepEqual(out.changed, ['minStock']);
    assert.deepEqual(out.data, { minStock: '8.00' });
  });

  it('legacy searchText 且文本字段变更：迁移为 canonical 形态', () => {
    const legacy = buildProductSearchText({
      name: '得力 A4 复印纸',
      code: 'T2001',
      spec: null,
      aliases: ['甲', '乙'],
    });
    const out = patch({ aliases: '甲,乙', searchText: legacy }, { name: '新名' });
    assert.ok(out.changed.includes('name'));
    assert.ok(out.changed.includes('searchText'));
    assert.equal(
      out.data.searchText,
      canonicalSearchText({ name: '新名', code: 'T2001', spec: null, aliases: ['甲', '乙'] }),
    );
  });

  it('脏 searchText（既非旧格式也非 canonical）且字段全不变：修复为 canonical', () => {
    const out = patch({ searchText: 'stale-garbage' }, {});
    assert.deepEqual(out.changed, ['searchText']);
    assert.equal(
      out.data.searchText,
      canonicalSearchText({ name: '得力 A4 复印纸', code: 'T2001', spec: null, aliases: [] }),
    );
  });
});
