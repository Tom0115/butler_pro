import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Prisma } from '../../generated/prisma-client/client.js';
import { requestAls } from '../logger/request-context.js';
import { applyStatementBudget, STATEMENT_TIMEOUT_CAP_MS, withStatementBudget } from './statement-budget.js';




function fakeTx(seen: string[]): Prisma.TransactionClient {
  return {
    $executeRaw: (_strings: TemplateStringsArray, ...values: unknown[]) => {
      seen.push(`${_strings.join('?')} :: ${values.map(String).join(',')}`);
      return Promise.resolve(1);
    },
  } as unknown as Prisma.TransactionClient;
}


function withDeadline<T>(leftMs: number, fn: () => Promise<T>): Promise<T> {
  return requestAls.run({ requestId: 'test-req', deadlineAt: Date.now() + leftMs }, fn);
}

describe('applyStatementBudget', () => {
  it('把剩余预算下推给 PG（set_config + is_local=true）', async () => {
    const seen: string[] = [];
    const ms = await withDeadline(8_000, () => applyStatementBudget(fakeTx(seen)));

    assert.equal(seen.length, 1);
    assert.match(seen[0], /set_config\('statement_timeout'/);
    assert.match(seen[0], /true/);


    assert.ok(ms !== null && ms > 7_000 && ms <= 8_000, `下推的毫秒数必须就是剩余预算，实际 ${ms}`);
    assert.ok(seen[0].includes(String(ms)), 'SQL 里的值必须就是返回的那个数');
  });

  it('剩余预算 ≥ 30s 时干脆不发 SQL：连接串已经写了 30s，下推等于白加一次往返', async () => {
    const seen: string[] = [];
    const ms = await withDeadline(120_000, () => applyStatementBudget(fakeTx(seen)));

    assert.equal(ms, null);
    assert.equal(seen.length, 0, '只收紧不放宽：预算比 30s 宽时没有任何约束要下推');
  });

  it('剩余预算刚好卡在上界内 1ms 时仍然下推（边界不能漏）', async () => {
    const seen: string[] = [];
    const ms = await withDeadline(STATEMENT_TIMEOUT_CAP_MS - 1, () => applyStatementBudget(fakeTx(seen)));

    assert.ok(ms !== null && ms <= STATEMENT_TIMEOUT_CAP_MS - 1, `实际 ${ms}`);
    assert.equal(seen.length, 1);
  });

  it('剩余预算极小也不会写成 0（0 = 关闭超时，语义完全相反）', async () => {
    const seen: string[] = [];
    const ms = await withDeadline(-5_000, () => applyStatementBudget(fakeTx(seen)));

    assert.equal(ms, 1);
    assert.ok(seen[0].includes('1'));
  });

  it('不在请求上下文里（无 deadlineAt）时什么都不做', async () => {
    const seen: string[] = [];
    const ms = await applyStatementBudget(fakeTx(seen));

    assert.equal(ms, null);
    assert.equal(seen.length, 0, '没有预算就没有「下推」这件事，不该凭空 SET 一条');
  });
});

describe('withStatementBudget', () => {
  it('有预算时先 set_config 再干活，并把事务上界放宽到预算之外', async () => {
    const seen: string[] = [];
    const calls: string[] = [];
    const db = {
      $transaction: (fn: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: unknown) => {
        calls.push(JSON.stringify(options));
        return fn(fakeTx(seen));
      },
    };

    const result = await withDeadline(10_000, () =>
      withStatementBudget(db as never, async (tx) => {
        assert.equal(seen.length, 1, 'work 必须在 set_config 之后才跑');
        return tx === undefined ? 'no-tx' : 'ok';
      }),
    );

    assert.equal(result, 'ok');
    const options = JSON.parse(calls[0]) as { maxWait: number; timeout: number };
    assert.ok(options.timeout > 10_000, 'timeout 必须大于预算，否则 P2028 会先于 PG 刹车');
    assert.ok(options.maxWait >= 500);
  });



  it('没有预算时不注入任何 SQL，也不开事务', async () => {
    const seen: string[] = [];
    let transactionCalls = 0;
    const db = {
      $transaction: (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        transactionCalls += 1;
        return fn(fakeTx(seen));
      },
    };

    const result = await withStatementBudget(db as never, (tx) => {
      assert.equal(tx, db as never, '无预算时应把原 client 直接交给 work，而不是假事务');
      return Promise.resolve('plain');
    });

    assert.equal(result, 'plain');
    assert.equal(seen.length, 0);
    assert.equal(transactionCalls, 0);
  });

  it('预算宽于 30s 上界时同样走直通（下推结果不会变）', async () => {
    const seen: string[] = [];
    let transactionCalls = 0;
    const db = {
      $transaction: (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        transactionCalls += 1;
        return fn(fakeTx(seen));
      },
    };

    const result = await withDeadline(44_900, () => withStatementBudget(db as never, () => Promise.resolve('fast')));

    assert.equal(result, 'fast');
    assert.equal(seen.length, 0);
    assert.equal(transactionCalls, 0, '这一步不会改变任何语义，只省掉三次往返');
  });
});
