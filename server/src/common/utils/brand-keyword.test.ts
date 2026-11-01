import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveBrandIds,
  resolveKeywordBrandIds,
  phraseMatchSql,
  productBrandPhraseMatch,
  planKeyword,
  unitNeedles,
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

describe('phraseMatchSql（精确阶段）', () => {
  it('单形态（回退阶段的词）：纯 search_text LIKE，不产出 IN () 空列表', () => {
    const frag = phraseMatchSql('products', { raw: 'zt', compact: '' }, []);
    assert.match(frag.sql, /products\.search_text LIKE \?/);
    assert.doesNotMatch(frag.sql, /brand_id/);
    assert.deepEqual(frag.values, ['%zt%']);
  });

  it('两形态（精确阶段的段）：raw 与 compact 两个 LIKE 同表 OR，再收口品牌', () => {
    const frag = phraseMatchSql('p', { raw: 'k-1', compact: 'k1' }, [3n, 8n]);
    assert.match(frag.sql, /p\.search_text LIKE \?/);
    assert.match(frag.sql, /OR p\.search_text LIKE \?/);
    assert.match(frag.sql, /OR p\."brand_id" IN \(\?,\?\)/);
    assert.deepEqual(frag.values, ['%k-1%', '%k1%', 3n, 8n]);
  });

  it('通配符按 LIKE 转义（搜 `50%` 不变通配）', () => {
    const frag = phraseMatchSql('products', { raw: '50%', compact: '50' }, []);
    assert.deepEqual(frag.values, ['%50\\%%', '%50%']);
  });
});

describe('productBrandPhraseMatch（Prisma where 版，降级 some 路径）', () => {
  it('两形态各一条 searchText contains；无品牌 = 单条，有品牌 = OR', () => {
    assert.deepEqual(productBrandPhraseMatch({ raw: 'k-1', compact: 'k1' }, []), {
      OR: [{ searchText: { contains: 'k-1' } }, { searchText: { contains: 'k1' } }],
    });
    assert.deepEqual(productBrandPhraseMatch({ raw: 'zt', compact: '' }, [3n]), {
      OR: [{ searchText: { contains: 'zt' } }, { brandId: { in: [3n] } }],
    });
  });
});

describe('planKeyword / unitNeedles（两阶段口径）', () => {
  it('精确阶段按段、回退阶段按词', () => {
    const plan = planKeyword('K-1 大瓶');
    assert.deepEqual(plan.precise, [
      { raw: 'k-1', compact: 'k1' },
      { raw: '大瓶', compact: '大瓶' },
    ]);
    assert.deepEqual(
      plan.fallback.map((u) => u.raw),
      ['k', '1', '大瓶'],
    );
  });

  it('needle：有 compact 且与 raw 不同才两个，中文段只一个（不漏 id IN 空列表）', () => {
    assert.deepEqual(unitNeedles({ raw: 'k-1', compact: 'k1' }), ['k-1', 'k1']);
    assert.deepEqual(unitNeedles({ raw: '大瓶', compact: '大瓶' }), ['大瓶']);
    assert.deepEqual(unitNeedles({ raw: 'zt', compact: '' }), ['zt']);
  });
});
