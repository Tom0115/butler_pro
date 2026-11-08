import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { withIdempotency } from '../src/common/idempotency-lite/with-idempotency.js';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }),
});

const TEST_USER = 9000000000001n;
const SCOPE = 'probe:idempotency-lite';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error('ASSERT FAILED: ' + msg);
}

async function cleanup(): Promise<void> {
  await prisma.idempotencyKey.deleteMany({ where: { userId: TEST_USER, scope: SCOPE } });
}

async function main(): Promise<void> {
  await cleanup();
  const key = randomUUID();
  let executions = 0;
  const work = async () => {
    executions += 1;
    return { response: { n: executions, key } };
  };

  const [a, b] = await Promise.all([
    withIdempotency(prisma, { userId: TEST_USER, scope: SCOPE, key, requestHash: 'h1' }, work),
    withIdempotency(prisma, { userId: TEST_USER, scope: SCOPE, key, requestHash: 'h1' }, work),
  ]);
  const rows = await prisma.idempotencyKey.findMany({
    where: { userId: TEST_USER, scope: SCOPE, key },
  });
  assert(rows.length === 1, `并发同 key 应只落 1 行，实际 ${rows.length}`);
  assert(JSON.stringify(a) === JSON.stringify(b), '并发两次返回应同一快照');
  assert(
    JSON.stringify(a) === JSON.stringify(rows[0].responseJson),
    '返回值应等于落库快照',
  );

  const before = executions;
  const c = await withIdempotency(
    prisma,
    { userId: TEST_USER, scope: SCOPE, key, requestHash: 'h1' },
    work,
  );
  assert(executions === before, '重放不应再次执行业务');
  assert(JSON.stringify(c) === JSON.stringify(a), '重放应返回原快照');

  let conflict = false;
  try {
    await withIdempotency(prisma, { userId: TEST_USER, scope: SCOPE, key, requestHash: 'h2' }, work);
  } catch (e) {
    const code = (e as { bizCode?: string }).bizCode;
    conflict = code === 'SYSTEM_IDEMPOTENCY_KEY_REUSED';
  }
  assert(conflict, '同 key 异 hash 应抛 SYSTEM_IDEMPOTENCY_KEY_REUSED');

  await cleanup();
  console.log('[probe:idempotency-lite] PASS — 并发同 key 只落一行 / 重放返回快照不重跑 / 同键异 hash 报冲突');
  await prisma.$disconnect();
}

main().catch(async (e) => {
  console.error('[probe:idempotency-lite] FAIL', e);
  await prisma.$disconnect();
  process.exit(1);
});
