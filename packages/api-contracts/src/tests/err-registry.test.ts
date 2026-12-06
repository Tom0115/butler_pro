// ERR 注册表护栏：锁错误码三项纪律——叶子 wire 值全局唯一、值恒等于「域名_键名」派生、退役码不复活。
// 错误码分域专码化迁移（brand→unit→category→customer→system）靠这张网保证不回潮、新码不撞车。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '../core/errors.js';

type Leaf = { path: string[]; value: string };

function leaves(node: unknown, path: string[] = []): Leaf[] {
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) =>
    typeof value === 'string' ? [{ path: [...path, key], value }] : leaves(value, [...path, key]),
  );
}

const ALL_LEAVES = leaves(ERR);

test('ERR 叶子 wire 值全局唯一（撞码会让前端分域处置错乱）', () => {
  const dup = ALL_LEAVES.filter(
    (leaf, i) => ALL_LEAVES.findIndex((other) => other.value === leaf.value) !== i,
  );
  assert.deepEqual(
    dup,
    [],
    `叶子 wire 值重复：${dup.map((d) => `${d.path.join('.')}=${d.value}`).join(', ')}`,
  );
});

test('叶子值恒等于 域名_键名 派生（顶层 OK 例外）', () => {
  for (const { path, value } of ALL_LEAVES) {
    if (path.length === 1) {
      assert.equal(value, 'OK', '顶层非域成员只有成功码 OK');
      continue;
    }
    assert.equal(value, path.join('_'), `${path.join('.')} 的值必须是「域名_键名」派生形式`);
  }
});

test('退役错误码不复活', () => {
  const RETIRED: string[] = [
    'AUTH_USERNAME_EXISTS',
    'ORDER_NOT_FOUND',
    'ORDER_NOT_EDITABLE',
    'ORDER_NOT_CANCELLABLE',
    'ORDER_VERSION_CONFLICT',
    'ORDER_ITEM_PRODUCT_DUPLICATED',
  ];
  for (const { path, value } of ALL_LEAVES) {
    assert.ok(!RETIRED.includes(value), `${path.join('.')} 复活了退役码 ${value}`);
  }
  assert.ok(!('USERNAME_EXISTS' in ERR.AUTH), 'AUTH 域不得再出现 USERNAME_* 键（用户重名已归位 SYSTEM_USERNAME_EXISTS）');
  assert.ok(!('ORDER' in ERR), 'ORDER 域已退役（2026-12-06 归位 SALE 域实体分层），不得重建');
});
