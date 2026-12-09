import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ProductSearchPlan } from '../../common/search/engine.js';
import { withSearchMatched } from './sale-search-core.js';
import { runSaleSearchLadder } from '../../common/search/engine.js';

function plan(over: Partial<ProductSearchPlan> = {}): ProductSearchPlan {
  return {
    q: '可乐',
    words: [],
    phrases: [{ raw: '可乐', compact: '' }],
    rankExtra: { phrase: '可乐', compact: '', codePrefixPattern: '' },
    looseWords: null,
    ...over,
  };
}

type PhaseCall = { phase: string; total: number };

function fakeRun(totals: Record<string, number>, log: PhaseCall[]) {
  return async (phase: string): Promise<{ total: number }> => {
    const total = totals[phase] ?? 0;
    log.push({ phase, total });
    return { total };
  };
}

describe('runSaleSearchLadder（列表三阶梯驱动）', () => {
  it('precise 命中即返，不跑后续档', async () => {
    const log: PhaseCall[] = [];
    const result = await runSaleSearchLadder(plan(), fakeRun({ precise: 3 }, log));
    assert.equal(result!.total, 3);
    assert.deepEqual(log.map((c) => c.phase), ['precise']);
  });

  it('precise 落空且无分词：返回 precise 结果（可能为 0），不跑 fallback', async () => {
    const log: PhaseCall[] = [];
    const result = await runSaleSearchLadder(plan({ words: [], looseWords: ['x'] }), fakeRun({ precise: 0 }, log));
    assert.equal(result!.total, 0);
    assert.deepEqual(log.map((c) => c.phase), ['precise']);
  });

  it('precise 落空有分词 → fallback 命中即返', async () => {
    const log: PhaseCall[] = [];
    const result = await runSaleSearchLadder(plan({ words: ['可'] }), fakeRun({ precise: 0, fallback: 5 }, log));
    assert.equal(result!.total, 5);
    assert.deepEqual(log.map((c) => c.phase), ['precise', 'fallback']);
  });

  it('fallback 落空且无切分词：返回 fallback 结果', async () => {
    const log: PhaseCall[] = [];
    const result = await runSaleSearchLadder(plan({ phrases: [], words: ['可'], looseWords: null }), fakeRun({ fallback: 0 }, log));
    assert.equal(result!.total, 0);
    assert.deepEqual(log.map((c) => c.phase), ['fallback']);
  });

  it('三阶梯依次落空时逐档执行，第三档兜底返回（哪怕 0 命中）', async () => {
    const log: PhaseCall[] = [];
    const result = await runSaleSearchLadder(
      plan({ words: ['可'], looseWords: ['可', '乐'] }),
      fakeRun({ precise: 0, fallback: 0, 'fallback-split': 0 }, log),
    );
    assert.equal(result!.total, 0);
    assert.deepEqual(log.map((c) => c.phase), ['precise', 'fallback', 'fallback-split']);
  });

  it('phrases 为空跳过 precise 直落 fallback', async () => {
    const log: PhaseCall[] = [];
    const result = await runSaleSearchLadder(plan({ phrases: [], words: ['可'] }), fakeRun({ fallback: 2 }, log));
    assert.equal(result!.total, 2);
    assert.deepEqual(log.map((c) => c.phase), ['fallback']);
  });

  it('fallback 命中后不再跑 fallback-split', async () => {
    const log: PhaseCall[] = [];
    const result = await runSaleSearchLadder(
      plan({ phrases: [], words: ['可'], looseWords: ['可', '乐'] }),
      fakeRun({ fallback: 7 }, log),
    );
    assert.equal(result!.total, 7);
    assert.deepEqual(log.map((c) => c.phase), ['fallback']);
  });
});

describe('withSearchMatched（详情行命中标注）', () => {
  const raw = [
    { searchText: '可乐 pepsi 500ml' },
    { searchText: '雪碧 330ml' },
    { searchText: '芬达' },
  ];

  it('命中词任一形态包含即标 true，未命中 false', () => {
    const dto = [{ id: '1' }, { id: '2' }, { id: '3' }];
    const out = withSearchMatched(raw, dto, 'pepsi');
    assert.deepEqual(out.map((o) => o.searchMatched), [true, false, false]);
    assert.deepEqual(out.map((o) => o.id), ['1', '2', '3']);
  });

  it('空 keyword 全部标 false（字段始终存在，与既有 wire 形状一致）', () => {
    const out = withSearchMatched(raw, [{ id: '1' }, { id: '2' }, { id: '3' }], undefined);
    assert.deepEqual(out.map((o) => o.searchMatched), [false, false, false]);
  });

  it('不修改入参 dto 行（返回新对象）', () => {
    const dto = [{ id: '1', searchMatched: false }];
    const out = withSearchMatched([{ searchText: '可乐' }], dto, '可乐');
    assert.equal(out[0]!.searchMatched, true);
    assert.equal(dto[0]!.searchMatched, false);
  });
});
