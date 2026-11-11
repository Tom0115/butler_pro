import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Prisma } from '../../generated/prisma-client/client.js';
import { runWithConcurrencyRetry } from './tx-retry.js';

function deadlock(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Transaction failed due to a write conflict or a deadlock', {
    code: 'P2034',
    clientVersion: 'test',
    meta: {},
  });
}

test('runWithConcurrencyRetry retries P2034 and then succeeds', async () => {
  let calls = 0;
  const result = await runWithConcurrencyRetry(async () => {
    calls += 1;
    if (calls < 3) throw deadlock();
    return 'ok';
  });
  assert.equal(result, 'ok');
  assert.equal(calls, 3);
});

test('runWithConcurrencyRetry gives up after 3 attempts', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      runWithConcurrencyRetry(async () => {
        calls += 1;
        throw deadlock();
      }),
    (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034',
  );
  assert.equal(calls, 3);
});

test('runWithConcurrencyRetry does not retry non-conflict errors', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      runWithConcurrencyRetry(async () => {
        calls += 1;
        throw new Error('boom');
      }),
    /boom/,
  );
  assert.equal(calls, 1);
});
