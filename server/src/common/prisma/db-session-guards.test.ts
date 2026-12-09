import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSessionTimezoneUtc,
  assertSessionTimeoutGuards,
  DB_IDLE_IN_TX_TIMEOUT_MS,
  DB_STATEMENT_TIMEOUT_MS,
} from './db-session-guards.js';

test('时区断言：UTC 与 Etc/UTC 双形态放行，非 UTC 值带原文抛启动失败', () => {
  assert.doesNotThrow(() => assertSessionTimezoneUtc('UTC'));
  assert.doesNotThrow(() => assertSessionTimezoneUtc('Etc/UTC'));
  assert.throws(
    () => assertSessionTimezoneUtc('Asia/Shanghai'),
    /数据库会话时区为 Asia\/Shanghai，必须为 UTC/,
  );
  assert.throws(() => assertSessionTimezoneUtc('America/New_York'), /^Error: 启动失败/);
});

test('超时保护断言：两条均非 0 放行，任一为 0 抛启动失败且消息带两个原始值', () => {
  assert.doesNotThrow(() => assertSessionTimeoutGuards('30000', '60000'));
  assert.doesNotThrow(() => assertSessionTimeoutGuards('5000', '60000'));
  assert.throws(
    () => assertSessionTimeoutGuards('0', '60000'),
    /statement_timeout=0, idle_in_transaction_session_timeout=60000/,
  );
  assert.throws(
    () => assertSessionTimeoutGuards('30000', '0'),
    /statement_timeout=30000, idle_in_transaction_session_timeout=0/,
  );
  assert.throws(() => assertSessionTimeoutGuards('30000', '0'), /^Error: 启动失败/);
});

test('会话超时常量钉值：语句 30s / 空闲事务 60s（值漂移将连带使 write-tx 推导超时的 deepEqual 钉值变红）', () => {
  assert.equal(DB_STATEMENT_TIMEOUT_MS, 30_000);
  assert.equal(DB_IDLE_IN_TX_TIMEOUT_MS, 60_000);
});
