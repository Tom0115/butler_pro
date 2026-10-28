import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveBrandIds,
  resolveKeywordBrandIds,
  keywordWordSql,
  productBrandWordMatch,
  type BrandKeywordDb,
} from './brand-keyword.js';
import { escapeLikePattern } from './like-escape.js';

/**
 * 品牌关键词两段式检索单测（方案 A，纯逻辑不连库）：
 * 锁「先按令牌解析 brand_id，再在商品表单表 OR brand_id IN」的构造契约。
 */

describe('resolveBrandIds', () => {
  it('按 search_token contains 解析品牌 id，通配符经 escapeLikePattern 转义', async () => {
    let captured: { where: { searchToken: { contains: string } }; select: unknown } | undefined;
    const db = {
      brand: {
        findMany: async (args: typeof captured) => {
          captured = args;
          return [{ id: 7n }, { id: 9n }];
        },
      },
    } as unknown as BrandKeywordDb;

    const ids = await resolveBrandIds(db, 'a%b_c');
    assert.deepEqual(ids, [7n, 9n]);
    assert.equal(captured?.where.searchToken.contains, escapeLikePattern('a%b_c'));
    assert.deepEqual(captured?.select, { id: true });
  });
});

describe('resolveKeywordBrandIds', () => {
  it('单查询把每个词映射为 id 数组（按 search_token 切分，词序无关）', async () => {
    // 模拟品牌表：每行带 searchToken 令牌串
    const table = [
      { id: 3n, searchToken: 'zheng zhengtai zt' },
      { id: 8n, searchToken: 'chint chintgroup' },
    ];
    let callCount = 0;
    const db = {
      brand: {
        findMany: async (args: { where: { OR: Array<{ searchToken: { contains: string } }> } }) => {
          callCount += 1;
          const needles = args.where.OR.map((o) => o.searchToken.contains.replace(/\\/g, ''));
          return table.filter((r) => needles.some((c) => r.searchToken.includes(c)));
        },
      },
    } as unknown as BrandKeywordDb;

    const map = await resolveKeywordBrandIds(db, ['zheng', 'none']);
    assert.equal(callCount, 1, '批量解析只发一次查询');
    assert.deepEqual(map.get('zheng'), [3n]);
    assert.deepEqual(map.get('none'), []);
  });
});

describe('productBrandWordMatch', () => {
  it('无命中 = 纯 searchText contains；有命中 = OR brandId in', () => {
    assert.deepEqual(productBrandWordMatch('zt', []), { searchText: { contains: 'zt' } });
    assert.deepEqual(productBrandWordMatch('zt', [3n, 8n]), {
      OR: [{ searchText: { contains: 'zt' } }, { brandId: { in: [3n, 8n] } }],
    });
  });
});

describe('keywordWordSql', () => {
  it('无品牌命中退化为纯 search_text LIKE（不产出 IN () 空列表）', () => {
    const frag = keywordWordSql('products', 'zt', []);
    assert.match(frag.sql, /products\.search_text LIKE \?/);
    assert.doesNotMatch(frag.sql, /brand_id/);
    assert.deepEqual(frag.values, ['%zt%']);
  });

  it('有品牌命中 → 同表 OR brand_id IN（保留 trgm/LIKE 与 btree 同表 BitmapOr）', () => {
    const frag = keywordWordSql('p', 'zt', [3n, 8n]);
    assert.match(frag.sql, /p\.search_text LIKE \?/);
    assert.match(frag.sql, /OR p\."brand_id" IN \(\?,\?\)/);
    assert.deepEqual(frag.values, ['%zt%', 3n, 8n]);
  });
});
