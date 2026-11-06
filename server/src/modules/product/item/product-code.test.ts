import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AUTO_CODE_PREFIX, AUTO_CODE_RESERVED_PATTERN, ERR } from '@butler/api-contracts';
import {
  assertCodeShape,
  nextAutoCode,
  resyncAutoCodeCounter,
  withProductCode,
} from './product-code.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';

// 取号的 SQL 语义（ON CONFLICT +1、水位只增不退、删商品不还号）由真库烟测覆盖——
// 这里锁两件不依赖 DB 的事：产出的编码形态，以及自动编码前缀与保留段判定是同一套口径。

type Db = Parameters<typeof nextAutoCode>[0];

// 假客户端：只回放 RETURNING 的结果，并记录发出去的 SQL 便于断言语句形态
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
    // 小写也算保留段：lower(code) 唯一索引把 p/P 视为同码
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

// 形态闸门：契约层只守表单入参，导入逐行构造入参走不到 zod —— 这里是"任何入口建出来的编码"最后一道口径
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
    assert.doesNotThrow(() => assertCodeShape('P1001', { generated: true }));
  });

  it('禁空白/字符集两条按同一份 codeIssue 口径报错', () => {
    assert.equal(codeOf(() => assertCodeShape('A B')), ERR.PRODUCT.CODE_INVALID);
    // 白名单 = 半角可打印 ASCII（不含空格）+ 汉字：连字符这类「编码里常见」的符号在内，西里尔字母/emoji 不在
    assert.equal(codeOf(() => assertCodeShape('A😀')), ERR.PRODUCT.CODE_INVALID);
    assert.equal(codeOf(() => assertCodeShape('А-1')), ERR.PRODUCT.CODE_INVALID);
    assert.doesNotThrow(() => assertCodeShape('A-1'));
  });
});

// ---- 水位自愈（2026-11-03）：计数器是外部状态，落后于已有 P 码时必须能被修回来，且只增不退 ----

type ResyncDb = Parameters<typeof resyncAutoCodeCounter>[0];

/** 假客户端：记录发出去的 SQL；只提供 $executeRaw（写语句不许用 $queryRaw 读 void 列，坑 120） */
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

// 真实路径（productUniqueGuard → guardDb）在确认撞的是编码唯一索引时带 uniqueField 标签；
// 不带标签代表「认不出撞了哪条约束」（guardDb 的回落分支），withProductCode 不得据此重试
const CODE_EXISTS = (code: string): BizException =>
  new BizException(ERR.PRODUCT.CODE_EXISTS, `商品编码"${code}"已存在`, { uniqueField: 'code' });

const CODE_EXISTS_UNTAGGED = (code: string): BizException =>
  new BizException(ERR.PRODUCT.CODE_EXISTS, `商品编码"${code}"已存在`);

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
    assert.match(sql[0], /COALESCE\(MAX\(substring\("code" from 2\)::bigint\), 1000\)/);
    assert.doesNotMatch(sql[0], /, 1000\) \+ 1/, '别在 COALESCE 上加 1，那会把自愈变成烧号');
  });

  it('SQL 里的 P 码形态与契约保留段判定一致（超过 18 位的码不参与水位计算，避免 ::bigint 溢出）', async () => {
    const { db, sql } = fakeExecDb();
    await resyncAutoCodeCounter(db);
    // 参数是从值时传进去的（不是拼进 SQL 文本），所以形态出现在参数侧
    assert.ok(sql[0].includes('^P[0-9]{1,18}$'), sql[0]);
    // 契约的保留段正则认的正是系统发出的号：两边必须是同一段语义
    assert.equal(AUTO_CODE_RESERVED_PATTERN.test('P1001'), true);
    assert.equal(AUTO_CODE_RESERVED_PATTERN.test('P' + '1'.repeat(19)), true);
  });
});

describe('withProductCode', () => {
  // 假 db：$queryRaw 既服务「取号」（INSERT ... RETURNING seq）又服务「撞码回查」（SELECT 1）；
  // $executeRaw 服务水位回填。taken=false 表示回查找不到该码（未真被占）。
  function fakeCodeDb(
    seqs: bigint[],
    opts: { taken?: boolean } = {},
  ): { db: Parameters<typeof withProductCode>[0]; sql: string[]; issued: () => number } {
    let next = 0;
    const sql: string[] = [];
    const db = {
      $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
        const text = strings.join('?');
        sql.push(`${text} :: ${values.map(String).join(',')}`);
        if (/INSERT INTO "product_code_counters"/.test(text)) {
          const seq = seqs[Math.min(next, seqs.length - 1)];
          next += 1;
          return Promise.resolve([{ seq }]);
        }
        return Promise.resolve(opts.taken === false ? [] : [{ one: 1 }]);
      },
      $executeRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
        sql.push(`${strings.join('?')} :: ${values.map(String).join(',')}`);
        return Promise.resolve(1);
      },
    } as unknown as Parameters<typeof withProductCode>[0];
    return { db, sql, issued: () => next };
  }

  it('自动号一次成功：只发一条取号语句，不触发自愈', async () => {
    const { db, sql } = fakeCodeDb([1001n]);
    const out = await withProductCode(db, { auto: true, write: async (code) => `wrote ${code}` });
    assert.equal(out, 'wrote P1001');
    assert.equal(sql.length, 1, '正常路径只发取号这一条');
    assert.match(sql[0], /INSERT INTO "product_code_counters"/);
  });

  it('自动号撞 CODE_EXISTS：先把水位抬回，再重取一次就成功', async () => {
    const { db, sql, issued } = fakeCodeDb([1001n, 2000n]);
    const out = await withProductCode(db, {
      auto: true,
      write: async (code) => {
        if (code === 'P1001') throw CODE_EXISTS(code);
        return code;
      },
    });
    assert.equal(out, 'P2000');
    assert.equal(issued(), 2, '重取一次');
    assert.equal(
      sql.filter((s) => /INSERT INTO "product_code_counters"/.test(s) && !/SELECT/.test(s)).length,
      2,
      '取号两次',
    );
    assert.equal(sql.filter((s) => /GREATEST/.test(s)).length, 1, '自愈只发一条回填语句');
  });

  it('手填码撞 CODE_EXISTS：只写一次、不重试、不碰计数器', async () => {
    const { db, sql } = fakeCodeDb([1001n]);
    let writes = 0;
    await assert.rejects(
      () =>
        withProductCode(db, {
          auto: false,
          manualCode: 'A-1',
          write: async (code) => {
            writes += 1;
            throw CODE_EXISTS(code);
          },
        }),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.CODE_EXISTS,
    );
    assert.equal(writes, 1);
    assert.equal(sql.length, 0, '手填路径根本不取号');
  });

  it('手填却没给码：显式失败，不悄悄发一个自动号', async () => {
    const { db, sql } = fakeCodeDb([1001n]);
    await assert.rejects(
      () => withProductCode(db, { auto: false, write: async (code) => code }),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.CODE_INVALID,
    );
    assert.equal(sql.length, 0);
  });

  it('只重试一次：第二次仍撞就原样抛出（不掩盖真实脏数据）', async () => {
    const { db, issued } = fakeCodeDb([1001n, 1002n, 1003n]);
    await assert.rejects(
      () =>
        withProductCode(db, {
          auto: true,
          write: async (code) => {
            throw CODE_EXISTS(code);
          },
        }),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.CODE_EXISTS,
    );
    assert.equal(issued(), 2);
  });

  it('CODE_EXISTS 但回查确认码没被占（如 dup_key 冲突被回落翻译）：不许重试、不许动水位', async () => {
    const { db, sql, issued } = fakeCodeDb([1001n, 1002n], { taken: false });
    await assert.rejects(
      () =>
        withProductCode(db, {
          auto: true,
          write: async (code) => {
            throw CODE_EXISTS_UNTAGGED(code);
          },
        }),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.CODE_EXISTS,
    );
    assert.equal(issued(), 1, '没确认是撞码就不重取号');
    assert.ok(
      !sql.some((s) => /GREATEST/.test(s)),
      '更不许抬水位：抬了就是白烧一个号，还把真因掩成「编码已存在」',
    );
  });

  it('别的错误不触发自愈（重名和取号水位无关，重试只会掩盖问题）', async () => {
    const { db, issued } = fakeCodeDb([1001n, 1002n]);
    await assert.rejects(
      () =>
        withProductCode(db, {
          auto: true,
          write: async () => {
            throw new BizException(ERR.PRODUCT.NAME_DUPLICATED, '已存在同名同规格的商品');
          },
        }),
      (e: unknown) => e instanceof BizException && e.bizCode === ERR.PRODUCT.NAME_DUPLICATED,
    );
    assert.equal(issued(), 1);
  });
});
