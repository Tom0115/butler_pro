// CRUD 并发探针的公共小工具（品牌 / 单位共用）：连接串解析、断言输出、并发度、操作人构造。
// 只放「与域无关」的东西；每个域的具体断言仍在各自的 probe 文件里，读起来才知道它在证明什么。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { JwtUserPayload } from '../src/modules/auth/auth.decorators.js';

// 50 并发：足够把「行锁排队 + READ COMMITTED 重新求值 WHERE」的最坏交错压出来，
// 又不至于把 dev PG 的连接打满（池按 CONCURRENCY + 10 配）
export const CONCURRENCY = 50;

export function resolveConnectionString(): string {
  if (process.env.DATABASE_URL?.startsWith('postgresql://')) return process.env.DATABASE_URL;
  const envFile = readFileSync(join(process.cwd(), '.env'), 'utf-8');
  const line = envFile.split('\n').find((l) => l.startsWith('DATABASE_URL='));
  const url = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  if (!url?.startsWith('postgresql://')) {
    throw new Error('DATABASE_URL 未配置（process.env 或 server/.env）');
  }
  return url;
}

export function makeCheck(tag: string) {
  return function check(label: string, ok: boolean, detail = '') {
    if (!ok) {
      console.error(`probe:${tag} FAIL — ${label}${detail ? `（${detail}）` : ''}`);
      process.exit(1);
    }
    console.log(`  ok ${label}`);
  };
}

// 操作人要落在真实 users 行上（operation_logs.user_id 有外键）
export function makeOperator(user: { id: bigint; username: string }): JwtUserPayload {
  return {
    sub: String(user.id),
    username: user.username,
    name: user.username,
    tokenVersion: 0,
  } as JwtUserPayload;
}
