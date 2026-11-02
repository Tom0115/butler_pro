import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AUTO_CODE_PREFIX, AUTO_CODE_RESERVED_PATTERN, ERR } from '@butler/api-contracts';
import { assertCodeShape, nextAutoCode } from './product-code.js';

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
