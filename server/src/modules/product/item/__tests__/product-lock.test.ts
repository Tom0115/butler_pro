import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  lockProductForEdit,
  lockProductsForEdit,
  type ProductLockTx,
} from '../product-lock.js';

type Captured = { text: string; values: unknown[] };

function fakeTx(rows: unknown[] = []) {
  const calls: Captured[] = [];
  const tx: ProductLockTx = {
    $queryRaw: ((strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push({ text: strings.join('?'), values });
      return Promise.resolve(rows);
    }) as ProductLockTx['$queryRaw'],
  };
  return { tx, calls };
}

describe('lockProductsForEdit', () => {
  it('空集跳过不发查询', async () => {
    const { tx, calls } = fakeTx();
    await lockProductsForEdit(tx, []);
    assert.equal(calls.length, 0);
  });

  it('去重按 id 升序以 FOR NO KEY UPDATE 单表加锁', async () => {
    const { tx, calls } = fakeTx();
    await lockProductsForEdit(tx, [3n, 1n, 3n, 2n]);
    assert.equal(calls.length, 1);
    const [captured] = calls;
    assert.match(captured.text, /SELECT id FROM products WHERE id IN/);
    assert.match(captured.text, /ORDER BY id FOR NO KEY UPDATE/);
    assert.ok(!captured.text.includes('JOIN'));
    const joined = captured.values[0] as { values?: unknown[] };
    assert.deepEqual(joined.values, [1n, 2n, 3n]);
  });
});

describe('lockProductForEdit', () => {
  it('单行按 id 参数化以 FOR NO KEY UPDATE OF p 加锁，不存在返回 null', async () => {
    const empty = fakeTx([]);
    assert.equal(await lockProductForEdit(empty.tx, 99n), null);
    assert.equal(empty.calls.length, 1);
    assert.ok(empty.calls[0].text.includes('FOR NO KEY UPDATE OF p'));
    assert.deepEqual(empty.calls[0].values, [99n]);
  });
});
