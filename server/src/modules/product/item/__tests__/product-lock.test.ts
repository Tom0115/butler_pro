import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Prisma } from '../../../../generated/prisma-client/client.js';
import { lockProductsForEdit } from '../product-lock.js';

type Captured = { text: string; values: unknown[] };

function fakeTx() {
  const calls: Captured[] = [];
  const tx = {
    $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      calls.push({ text: strings.join('?'), values });
      return Promise.resolve([]);
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, calls };
}

test('lockProductsForEdit skips when no ids', async () => {
  const { tx, calls } = fakeTx();
  await lockProductsForEdit(tx, []);
  assert.equal(calls.length, 0);
});

test('lockProductsForEdit dedupes and locks ascending with FOR NO KEY UPDATE', async () => {
  const { tx, calls } = fakeTx();
  await lockProductsForEdit(tx, [3n, 1n, 3n, 2n]);
  assert.equal(calls.length, 1);
  const [captured] = calls;
  assert.match(captured.text, /SELECT id FROM products WHERE id IN/);
  assert.match(captured.text, /ORDER BY id FOR NO KEY UPDATE/);
  const joined = captured.values[0] as { values?: unknown[] };
  assert.deepEqual(joined.values, [1n, 2n, 3n]);
});
