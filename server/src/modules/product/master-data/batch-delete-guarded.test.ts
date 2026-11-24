import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BATCH_DELETE_SKIP_REASON } from '@butler/api-contracts';
import { lockRecheckDeleteGuarded } from './batch-delete-guarded.js';

test('按 id 升序 FOR UPDATE 加锁，复核在锁后，只删无引用行', async () => {
  const seq: string[] = [];
  const sqlRef = { text: '' };
  const rows = [
    { id: 1n, name: 'A' },
    { id: 2n, name: 'B' },
  ];
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray) => {
      seq.push('lock');
      sqlRef.text = strings.join(' ');
      return rows;
    },
  } as never;
  const deleted: bigint[] = [];
  const out = await lockRecheckDeleteGuarded(tx, {
    table: 'brands',
    ids: [1n, 2n],
    nameOf: new Map(),
    recheckInUseReasons: async (_tx, aliveIds) => {
      seq.push('refcheck');
      assert.deepEqual(aliveIds, [1n, 2n]);
      return new Map([['2', '已被商品引用']]);
    },
    deleteRows: async (_tx, ids) => {
      seq.push('delete');
      deleted.push(...ids);
      return ids.length;
    },
  });
  assert.match(sqlRef.text, /ORDER BY id FOR UPDATE/);
  assert.deepEqual(seq, ['lock', 'refcheck', 'delete']);
  assert.equal(out.count, 1);
  assert.deepEqual(deleted, [1n]);
  assert.deepEqual(out.candidates, [{ id: '1', name: 'A' }]);
  assert.deepEqual(out.recheckSkipped, [
    {
      id: '2',
      name: 'B',
      reason: '已被商品引用',
      reasonCode: BATCH_DELETE_SKIP_REASON.IN_USE,
    },
  ]);
});

test('加锁只拿到部分候选：锁不到的行补 skipped，名字回填预读真名', async () => {
  const tx = { $queryRaw: async () => [{ id: 1n, name: 'A' }] } as never;
  const out = await lockRecheckDeleteGuarded(tx, {
    table: 'units',
    ids: [1n, 2n],
    nameOf: new Map([['2', 'B']]),
    recheckInUseReasons: async () => new Map(),
    deleteRows: async (_tx, ids) => ids.length,
  });
  assert.equal(out.count, 1);
  assert.deepEqual(out.recheckSkipped, [
    {
      id: '2',
      name: 'B',
      reason: '不存在或已被删除',
      reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
    },
  ]);
});

test('无可删行：不调用 deleteRows', async () => {
  let deleteCalled = false;
  const tx = { $queryRaw: async () => [] } as never;
  const out = await lockRecheckDeleteGuarded(tx, {
    table: 'customers',
    ids: [1n],
    nameOf: new Map(),
    recheckInUseReasons: async () => new Map(),
    deleteRows: async () => {
      deleteCalled = true;
      return 0;
    },
  });
  assert.equal(deleteCalled, false);
  assert.equal(out.count, 0);
  assert.deepEqual(out.recheckSkipped, [
    {
      id: '1',
      name: '#1',
      reason: '不存在或已被删除',
      reasonCode: BATCH_DELETE_SKIP_REASON.MISSING,
    },
  ]);
});
