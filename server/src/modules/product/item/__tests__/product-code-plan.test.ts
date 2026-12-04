import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AUTO_CODE_RESERVED_MESSAGE, ERR } from '@butler/api-contracts';
import { resolveProductCode } from '../product-code-plan.js';

const bizOf = (fn: () => unknown): { bizCode?: string; bizMessage?: string } => {
  try {
    fn();
  } catch (e) {
    return e as { bizCode?: string; bizMessage?: string };
  }
  return {};
};

describe('resolveProductCode · 空值分支', () => {
  it('create/import：undefined、空串、纯空白都归 auto', () => {
    for (const raw of [undefined, '', '   ', '\t　']) {
      assert.deepEqual(resolveProductCode({ raw, action: 'create' }), { kind: 'auto' });
      assert.deepEqual(resolveProductCode({ raw, action: 'import' }), { kind: 'auto' });
    }
  });

  it('update 未提交（undefined）：keep 沿用 before.code', () => {
    assert.deepEqual(resolveProductCode({ raw: undefined, action: 'update', beforeCode: 'A-1' }), {
      kind: 'keep',
      code: 'A-1',
    });
  });

  it('update 提交空串：不 keep 不 auto，形状门拒（契约 min(1) 的服务层兜底同向）', () => {
    const { bizCode, bizMessage } = bizOf(() =>
      resolveProductCode({ raw: '', action: 'update', beforeCode: 'A-1' }),
    );
    assert.equal(bizCode, ERR.PRODUCT.CODE_INVALID);
    assert.match(bizMessage ?? '', /至少要有一个字母、数字或汉字/);
  });
});

describe('resolveProductCode · update 同值回传', () => {
  it('自动码商品原样回传 P1001：keep 放行（保留段门不拦同值）', () => {
    assert.deepEqual(resolveProductCode({ raw: 'P1001', action: 'update', beforeCode: 'P1001' }), {
      kind: 'keep',
      code: 'P1001',
    });
  });

  it('手填码原样回传：keep', () => {
    assert.deepEqual(resolveProductCode({ raw: 'A-1', action: 'update', beforeCode: 'A-1' }), {
      kind: 'keep',
      code: 'A-1',
    });
  });

  it('改成别的保留段值：manual 路径先撞保留段门（与 before 异值才判）', () => {
    const { bizCode, bizMessage } = bizOf(() =>
      resolveProductCode({ raw: 'P9999', action: 'update', beforeCode: 'A-1' }),
    );
    assert.equal(bizCode, ERR.PRODUCT.CODE_INVALID);
    assert.equal(bizMessage, `编码"P9999"${AUTO_CODE_RESERVED_MESSAGE}`);
  });
});

describe('resolveProductCode · 形状门与保留段门', () => {
  const cases: Array<{
    name: string;
    raw: string;
    wantCode?: string;
    wantMessage?: string | RegExp;
  }> = [
    { name: '含空白', raw: 'A B', wantMessage: /编码"A B"不能包含空格/ },
    { name: '字符集越界（emoji）', raw: 'A😀', wantMessage: /只能使用半角字母、数字、符号和汉字/ },
    { name: '字符集越界（西里尔）', raw: 'А-1', wantMessage: /只能使用半角字母、数字、符号和汉字/ },
    { name: '纯符号', raw: '!!!', wantMessage: /至少要有一个字母、数字或汉字/ },
    { name: '保留段大写', raw: 'P1001', wantMessage: AUTO_CODE_RESERVED_MESSAGE },
    { name: '保留段小写（大小写同码）', raw: 'p1001', wantMessage: AUTO_CODE_RESERVED_MESSAGE },
    {
      name: '全角Ｐ归一后落保留段',
      raw: 'Ｐ2002',
      wantCode: 'P2002',
      wantMessage: AUTO_CODE_RESERVED_MESSAGE,
    },
    { name: '合法手填码', raw: 'A-1', wantCode: 'A-1' },
    {
      name: '全角段折半角后收',
      raw: 'Ａ－１',
      wantCode: 'A-1',
    },
  ];

  for (const { name, raw, wantCode, wantMessage } of cases) {
    it(`${name}（create）`, () => {
      const outcome = () => resolveProductCode({ raw, action: 'create' });
      if (wantMessage == null) {
        assert.deepEqual(outcome(), { kind: 'manual', code: wantCode });
        return;
      }
      const { bizCode, bizMessage } = bizOf(outcome);
      assert.equal(bizCode, ERR.PRODUCT.CODE_INVALID);
      if (typeof wantMessage === 'string') {
        assert.equal(bizMessage, `编码"${wantCode ?? raw}"${wantMessage}`);
      } else {
        assert.match(bizMessage ?? '', wantMessage);
      }
    });
  }

  it('三入口对同一非法值同码同形（import 与 create 错误面一致）', () => {
    for (const action of ['create', 'import', 'update'] as const) {
      const { bizCode, bizMessage } = bizOf(() =>
        resolveProductCode({ raw: 'P8888', action, beforeCode: 'A-1' }),
      );
      assert.equal(bizCode, ERR.PRODUCT.CODE_INVALID);
      assert.equal(bizMessage, `编码"P8888"${AUTO_CODE_RESERVED_MESSAGE}`);
    }
  });

  it('合法手填码三入口一致产出 manual 且归一', () => {
    for (const action of ['create', 'import', 'update'] as const) {
      assert.deepEqual(resolveProductCode({ raw: ' A-1 ', action, beforeCode: 'B-2' }), {
        kind: 'manual',
        code: 'A-1',
      });
    }
  });
});
