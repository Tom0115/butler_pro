import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AUTO_CODE_PREFIX, AUTO_CODE_RESERVED_PATTERN, ERR } from '@butler/api-contracts';
import {
  assertCodeShape,
  isAutoCodeConflict,
  nextAutoCode,
  reserveAutoCodes,
  resyncAutoCodeCounter,
} from '../product.service.js';
import { BizException } from '../../../../common/exceptions/biz.exception.js';

type Db = Parameters<typeof nextAutoCode>[0];

function fakeDb(seq: bigint): { db: Db; sql: string[] } {
  const sql: string[] = [];
  const db = {
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      sql.push(`${strings.join('?')} :: ${values.map(String).join(',')}`);
      return Promise.resolve([{ seq }]);
    },
  } as unknown as Db;
  return { db, sql };
}

describe('nextAutoCode', () => {
  it('产出 P + 顺序号（不补零）', async () => {
    const { db } = fakeDb(1001n);
    assert.equal(await nextAutoCode(db), 'P1001');
    const { db: big } = fakeDb(10000n);
    assert.equal(await nextAutoCode(big), 'P10000');
  });

  it('取号是单条原子语句（有则 +1、无则建），不是先查后写', async () => {
    const { db, sql } = fakeDb(1002n);
    await nextAutoCode(db);
    assert.equal(sql.length, 1);
    assert.match(sql[0], /INSERT INTO "product_code_counters"/);
    assert.match(sql[0], /ON CONFLICT \("scope"\) DO UPDATE/);
    assert.match(sql[0], /"seq" = "product_code_counters"\."seq" \+ 1/);
    assert.match(sql[0], /RETURNING "seq"/);
  });

  it('产出的编码必然落在保留段里（手填拦的就是系统给的那一段）', async () => {
    const { db } = fakeDb(1007n);
    const code = await nextAutoCode(db);
    assert.ok(code.startsWith(AUTO_CODE_PREFIX));
    assert.ok(AUTO_CODE_RESERVED_PATTERN.test(code));

    assert.ok(AUTO_CODE_RESERVED_PATTERN.test(code.toLowerCase()));
    assert.ok(!AUTO_CODE_RESERVED_PATTERN.test('P-1007'));
    assert.ok(!AUTO_CODE_RESERVED_PATTERN.test('1007'));
  });

  it('计数器没回序号就显式失败（不静默产出坏编码）', async () => {
    const db = {
      $queryRaw: () => Promise.resolve([{}]),
    } as unknown as Db;
    await assert.rejects(() => nextAutoCode(db), /商品编码计数器未返回序号/);
  });
});

describe('assertCodeShape', () => {
  const codeOf = (fn: () => void): string => {
    try {
      fn();
    } catch (e) {
      return (e as { bizCode?: string }).bizCode ?? '';
    }
    return '';
  };

  it('手填占用 P+数字保留段被拒（错误码 PRODUCT_CODE_INVALID）', () => {
    assert.equal(codeOf(() => assertCodeShape('P1001')), ERR.PRODUCT.CODE_INVALID);
  });

  it('系统自动分配的号跳过保留段判定（否则自动分配全废）', () => {
    assert.doesNotThrow(() => assertCodeShape('P1001', { origin: 'auto' }));
  });

  it('禁空白/字符集两条按同一份 codeIssue 口径报错', () => {
    assert.equal(codeOf(() => assertCodeShape('A B')), ERR.PRODUCT.CODE_INVALID);

    assert.equal(codeOf(() => assertCodeShape('A😀')), ERR.PRODUCT.CODE_INVALID);
    assert.equal(codeOf(() => assertCodeShape('А-1')), ERR.PRODUCT.CODE_INVALID);
    assert.doesNotThrow(() => assertCodeShape('A-1'));
  });
});

type ResyncDb = Parameters<typeof resyncAutoCodeCounter>[0];

function fakeExecDb(): { db: ResyncDb; sql: string[] } {
  const sql: string[] = [];
  const db = {
    $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      sql.push(`${strings.join('?')} :: ${values.map(String).join(',')}`);
      return Promise.resolve(1);
    },
  } as unknown as ResyncDb;
  return { db, sql };
}

describe('resyncAutoCodeCounter', () => {
  it('一条语句把水位抬到「现存 P 码最大序号」，用 GREATEST 只增不退', async () => {
    const { db, sql } = fakeExecDb();
    await resyncAutoCodeCounter(db);
    assert.equal(sql.length, 1);
    assert.match(sql[0], /INSERT INTO "product_code_counters"/);
    assert.match(sql[0], /MAX\(substring\("code" from 2\)::bigint\)/);
    assert.match(sql[0], /~\*/, 'P 码匹配必须大小写不敏感（lower(code) 唯一索引把 p/P 视为同码）');
    assert.match(sql[0], /ON CONFLICT \("scope"\) DO UPDATE/);
    assert.match(sql[0], /GREATEST\("product_code_counters"\."seq", EXCLUDED\."seq"\)/, '水位只增不退');
  });

  it('空表/无 P 码时落到起始值 1000（下一个号仍是 P1001，自愈本身不烧号）', async () => {
    const { db, sql } = fakeExecDb();
    await resyncAutoCodeCounter(db);
    assert.match(sql[0], /COALESCE\(MAX\(substring\("code" from 2\)::bigint\), \?\)/);
    assert.ok(sql[0].includes(' :: product,1000,'), '起始序号与取号起始同源（AUTO_CODE_SEQ_START）');
    assert.doesNotMatch(sql[0], /, 1000\) \+ 1/, '别在 COALESCE 上加 1，那会把自愈变成烧号');
  });

  it('SQL 里的 P 码形态与契约保留段判定一致（超过 18 位的码不参与水位计算，避免 ::bigint 溢出）', async () => {
    const { db, sql } = fakeExecDb();
    await resyncAutoCodeCounter(db);

    assert.ok(sql[0].includes('^P[0-9]{1,18}$'), sql[0]);

    assert.equal(AUTO_CODE_RESERVED_PATTERN.test('P1001'), true);
    assert.equal(AUTO_CODE_RESERVED_PATTERN.test('P' + '1'.repeat(19)), true);
  });
});

type ReserveDb = Parameters<typeof reserveAutoCodes>[0];

function fakeReserveDb(end: bigint): { db: ReserveDb; sql: string[] } {
  const sql: string[] = [];
  const db = {
    $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      sql.push(`${strings.join('?')} :: ${values.map(String).join(',')}`);
      return Promise.resolve(1);
    },
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      sql.push(`${strings.join('?')} :: ${values.map(String).join(',')}`);
      return Promise.resolve([{ seq: end }]);
    },
  } as unknown as ReserveDb;
  return { db, sql };
}

describe('reserveAutoCodes', () => {
  it('count 为 0 时不取号、不发任何 SQL', async () => {
    const { db, sql } = fakeReserveDb(1003n);
    assert.deepEqual(await reserveAutoCodes(db, 0), []);
    assert.equal(sql.length, 0);
  });

  it('先抬水位、再一条语句预分配连续号段，并倒推出全部编码', async () => {
    const { db, sql } = fakeReserveDb(1003n);
    assert.deepEqual(await reserveAutoCodes(db, 3), ['P1001', 'P1002', 'P1003']);
    assert.equal(sql.length, 2);
    assert.match(sql[0], /GREATEST/, '先 resync 防计数器落后');
    assert.match(sql[1], /INSERT INTO "product_code_counters"/);
    assert.match(sql[1], /"seq" = "product_code_counters"\."seq" \+ \?/);
    assert.match(sql[1], /RETURNING "seq"/);
  });

  it('计数器没回结束序号就显式失败', async () => {
    const db = {
      $executeRaw: () => Promise.resolve(1),
      $queryRaw: () => Promise.resolve([{}]),
    } as unknown as ReserveDb;
    await assert.rejects(() => reserveAutoCodes(db, 2), /商品编码计数器未返回序号/);
  });

  it('超过 Number.MAX_SAFE_INTEGER 的计数器仍按 BigInt 精确倒推，不丢精度', async () => {
    const { db } = fakeReserveDb(9007199254740993n);
    assert.deepEqual(await reserveAutoCodes(db, 2), [
      'P9007199254740992',
      'P9007199254740993',
    ]);
  });
});

describe('isAutoCodeConflict', () => {
  it('只有 CODE_EXISTS 且 uniqueField=code 才算撞码', () => {
    assert.equal(
      isAutoCodeConflict(
        new BizException(ERR.PRODUCT.CODE_EXISTS, '编码已存在', { uniqueField: 'code' }),
      ),
      true,
    );
    assert.equal(
      isAutoCodeConflict(new BizException(ERR.PRODUCT.CODE_EXISTS, '编码已存在')),
      false,
    );
    assert.equal(
      isAutoCodeConflict(
        new BizException(ERR.PRODUCT.NAME_DUPLICATED, '重名', { uniqueField: 'dup_key' }),
      ),
      false,
    );
  });
});
