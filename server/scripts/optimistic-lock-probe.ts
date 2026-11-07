
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '../src/generated/prisma-client/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { formatDateTime } from '../src/common/utils/date.js';

function resolveConnectionString(): string {
  if (process.env.DATABASE_URL?.startsWith('postgresql://')) return process.env.DATABASE_URL;
  const envFile = readFileSync(join(process.cwd(), '.env'), 'utf-8');
  const line = envFile.split('\n').find((l) => l.startsWith('DATABASE_URL='));
  const url = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  if (!url?.startsWith('postgresql://')) {
    throw new Error('DATABASE_URL 未配置（process.env 或 server/.env）');
  }
  return url;
}

function check(label: string, ok: boolean, detail = '') {
  if (!ok) {
    console.error(`probe:lock FAIL — ${label}${detail ? `（${detail}）` : ''}`);
    process.exit(1);
  }
  console.log(`  ok ${label}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const connectionString = resolveConnectionString();
  const a = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const b = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

  try {
    await a.$executeRaw`DROP TABLE IF EXISTS lock_probe_audit`;
    await a.$executeRaw`
      CREATE TABLE lock_probe_audit (
        id int PRIMARY KEY,
        note text,
        version int NOT NULL DEFAULT 0,
        updated_at timestamptz(3) NOT NULL
      )`;


    await a.$executeRaw`INSERT INTO lock_probe_audit VALUES (1, 'v0', 0, now())`;
    const [r0] = await a.$queryRaw<Array<{ updated_at: Date }>>`
      SELECT updated_at FROM lock_probe_audit WHERE id = 1`;
    const staleToken = formatDateTime(r0.updated_at);
    await a.$executeRaw`UPDATE lock_probe_audit SET note = 'v1', updated_at = now() WHERE id = 1`;
    const [r1] = await a.$queryRaw<Array<{ updated_at: Date }>>`
      SELECT updated_at FROM lock_probe_audit WHERE id = 1`;

    const sameSecond = formatDateTime(r1.updated_at) === staleToken;
    check(
      '秒级令牌在快速连续写入下失去区分力（这正是不用时间戳做令牌的原因）',
      sameSecond,
      `旧=${staleToken} 新=${formatDateTime(r1.updated_at)}`,
    );

    check(
      '存储层毫秒精度完好（丢精度只发生在秒级渲染）',
      r1.updated_at.getTime() !== r0.updated_at.getTime(),
    );


    await a.$executeRaw`DELETE FROM lock_probe_audit`;
    await a.$executeRaw`INSERT INTO lock_probe_audit VALUES (1, 'v0', 0, now())`;

    const casWrite = (db: PrismaClient, note: string, expectedVersion: number) =>
      db.$transaction(async (tx) => {

        const affected = await tx.$executeRaw`
          UPDATE lock_probe_audit SET note = ${note}, version = version + 1, updated_at = now()
          WHERE id = 1 AND version = ${expectedVersion}`;
        await sleep(150);
        return affected;
      });

    const [affA, affB] = await Promise.all([
      casWrite(a, '甲', 0),
      (async () => {
        await sleep(40);
        return casWrite(b, '乙', 0);
      })(),
    ]);
    check(
      'version CAS 并发：恰好一人写入成功（另一人 0 行 → P2025 → 业务错误）',
      affA + affB === 1,
      `甲影响 ${affA} 行、乙影响 ${affB} 行`,
    );
    const [final] = await a.$queryRaw<Array<{ version: number; note: string }>>`
      SELECT version, note FROM lock_probe_audit WHERE id = 1`;
    check('失败者未污染数据：version 只前进一步', final.version === 1, `version=${final.version}`);
    check('胜出者的写入被保留（无丢失更新）', ['甲', '乙'].includes(final.note), `note=${final.note}`);


    const replay = await a.$executeRaw`
      UPDATE lock_probe_audit SET note = 'replay', version = version + 1, updated_at = now()
      WHERE id = 1 AND version = 0`;
    check('持过期令牌重放：0 行受影响（拒绝而不是静默覆盖）', replay === 0, `影响 ${replay} 行`);




    await a.$executeRaw`DELETE FROM lock_probe_audit`;
    await a.$executeRaw`INSERT INTO lock_probe_audit VALUES (1, '原始', 0, now())`;

    const editTx = a.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<Array<{ version: number }>>`
        SELECT version FROM lock_probe_audit WHERE id = 1`;
      await sleep(350);
      return tx.$executeRaw`
        UPDATE lock_probe_audit SET note = '编辑内容', version = version + 1, updated_at = now()
        WHERE id = 1 AND version = ${row.version}`;
    });
    const cancelTx = (async () => {
      await sleep(80);
      return b.$transaction(async (tx) => {
        const [row] = await tx.$queryRaw<Array<{ version: number }>>`
          SELECT version FROM lock_probe_audit WHERE id = 1`;
        await sleep(100);

        return tx.$executeRaw`
          UPDATE lock_probe_audit SET note = '已作废', version = version + 1, updated_at = now()
          WHERE id = 1 AND version = ${row.version}`;
      });
    })();
    const [editAff, cancelAff] = await Promise.all([editTx, cancelTx]);
    check(
      '编辑 vs 作废 并发：恰好一人生效（作废已并入同一条 version 链）',
      editAff + cancelAff === 1,
      `编辑影响 ${editAff} 行、作废影响 ${cancelAff} 行`,
    );
    const [after34] = await a.$queryRaw<Array<{ version: number }>>`
      SELECT version FROM lock_probe_audit WHERE id = 1`;
    check('编辑/作废并发后 version 只前进一步', after34.version === 1, `version=${after34.version}`);




    const [order] = await a.$queryRaw<Array<{ id: bigint; version: number }>>`
      SELECT id, version FROM sales_orders ORDER BY id LIMIT 1`;
    if (order) {
      let hitCode: string | null = null;
      try {
        await a.$transaction(async (tx) => {
          await tx.salesOrder.update({
            where: { id: order.id, version: order.version + 999 },
            data: { version: { increment: 1 } },
          });
        });
      } catch (e) {
        hitCode = (e as { code?: string }).code ?? null;
      }
      check(
        '真实模型：版本谓词不命中 → P2025（guardDb 的翻译入口）',
        hitCode === 'P2025',
        `实测 code=${hitCode}`,
      );


      const beforeVersion = order.version;
      try {
        await a.$transaction(async (tx) => {
          await tx.salesOrder.update({
            where: { id: order.id, version: beforeVersion },
            data: { version: { increment: 1 } },
          });
          throw new Error('__probe_rollback__');
        });
      } catch (e) {
        if ((e as Error).message !== '__probe_rollback__') throw e;
      }
      const [after] = await a.$queryRaw<Array<{ version: number }>>`
        SELECT version FROM sales_orders WHERE id = ${order.id}`;
      check('真实模型：命中路径推进 version 且回滚后业务表零改动', after.version === beforeVersion);
    }

    console.log('probe:lock PASS — 秒级令牌反例 / CAS 互斥 / 过期重放拒绝 / 真实模型 P2025 全部成立');
  } finally {

    await a.$executeRaw`DROP TABLE IF EXISTS lock_probe_audit`.catch(() => undefined);
    await a.$disconnect();
    await b.$disconnect();
  }
}

main().catch((err) => {
  console.error('probe:lock FAIL —', err instanceof Error ? err.message : err);
  process.exit(1);
});
