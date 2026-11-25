import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { keywordTokenConds, nameRankSql } from './search-conditions.js';
import { parseKeywordQuery } from './search-text.js';

describe('keywordTokenConds', () => {
  it('空关键词零词元 → 空数组，调用方自行兜 TRUE', () => {
    assert.deepEqual(keywordTokenConds(parseKeywordQuery('')), []);
    assert.deepEqual(keywordTokenConds(parseKeywordQuery('   ')), []);
  });

  it('每词元一枚 token needle，含符号词取 compact（AB-CD → abcd）', () => {
    const conds = keywordTokenConds(parseKeywordQuery('AB-CD 电机'));
    assert.equal(conds.length, 2);
    for (const cond of conds) assert.match(cond.text, /search_token LIKE/);
    assert.deepEqual(
      conds.map((c) => c.values[0]),
      ['%abcd%', '%电机%'],
    );
  });

  it('compact 为空退回 raw 时过 escapeLikePattern：搜 % 不会命中全表', () => {
    const conds = keywordTokenConds(parseKeywordQuery('%'));
    assert.deepEqual(conds[0]!.values[0], '%\\%%');
  });
});

describe('nameRankSql', () => {
  it('空关键词 → null，调用方退 ORDER BY id DESC', () => {
    assert.equal(nameRankSql(''), null);
  });

  it('精确/前缀/其余三档 CASE：入参过 normalizeForDup、前缀 needle 带转义', () => {
    const rank = nameRankSql('公牛')!;
    assert.match(rank.text, /CASE WHEN name_norm =/);
    assert.match(rank.text, /WHEN name_norm LIKE/);
    assert.match(rank.text, /THEN 0/);
    assert.match(rank.text, /THEN 1/);
    assert.match(rank.text, /ELSE 2 END/);
    assert.deepEqual(rank.values, ['公牛', '公牛%']);
  });

  it('归一入参：全角折半角、空白删除后进 rank', () => {
    const rank = nameRankSql('ＡＢＣ　Ｄ')!;
    assert.deepEqual(rank.values, ['abcd', 'abcd%']);
  });
});
