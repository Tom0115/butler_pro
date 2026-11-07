

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { JwtUserPayload } from '../src/modules/auth/auth.decorators.js';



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


export function makeOperator(user: { id: bigint; username: string }): JwtUserPayload {
  return {
    sub: String(user.id),
    username: user.username,
    name: user.username,
    tokenVersion: 0,
  } as JwtUserPayload;
}
