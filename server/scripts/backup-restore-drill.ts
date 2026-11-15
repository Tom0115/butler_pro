
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

const SERVER_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = join(SERVER_ROOT, '..');
const CONTAINER = process.env.PG_CONTAINER ?? 'butler-postgres';
const SRC_DB = process.env.PG_DB ?? 'butler';
const PG_USER = process.env.PG_USER ?? 'butler';
const TMP_DB = `butler_restore_drill_${Date.now()}`;
const DUMP_DIR = join(ROOT, 'backups');
const DUMP_FILE = join(DUMP_DIR, `drill-${Date.now()}.dump`);

const log = (m: string) => console.log(`  ${m}`);
const fail = (m: string) => {
  console.error(`\ndrill:backup FAIL — ${m}`);
  process.exitCode = 1;
};

function dockerExec(args: string[], opts: { stdin?: boolean } = {}) {
  return execFileSync('docker', ['exec', ...(opts.stdin ? ['-i'] : []), CONTAINER, ...args], {
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function runWithRedirect(command: string, outFile: string, splitArgs: string[]) {
  const { openSync, closeSync } = require('node:fs');
  const fd = openSync(outFile, 'w');
  try {
    execFileSync(command, splitArgs, { stdio: ['ignore', fd, 'pipe'] });
  } finally {
    closeSync(fd);
  }
}

function runWithStdin(command: string, inFile: string, splitArgs: string[]) {
  const { openSync, closeSync } = require('node:fs');
  const fd = openSync(inFile, 'r');
  try {
    return execFileSync(command, splitArgs, {
      stdio: [fd, 'pipe', 'pipe'],
      encoding: 'utf-8',
    });
  } finally {
    closeSync(fd);
  }
}

function psql(db: string, sql: string, user = PG_USER) {
  return dockerExec(['psql', '-U', user, '-d', db, '-tA', '-v', 'ON_ERROR_STOP=1', '-c', sql]);
}

async function main() {
  console.log(`备份恢复演练：${SRC_DB} → ${TMP_DB}\n`);

  try {
    dockerExec(['pg_isready', '-U', PG_USER, '-d', SRC_DB]);
    log(`ok   容器 ${CONTAINER} 可达`);
  } catch {
    return fail(`容器 ${CONTAINER} 不可达（先 pnpm db:up）`);
  }

  mkdirSync(DUMP_DIR, { recursive: true });
  try {
    runWithRedirect('docker', DUMP_FILE, ['exec', CONTAINER, 'pg_dump', '-U', PG_USER, '-d', SRC_DB, '-Fc']);
  } catch (e) {
    return fail(`pg_dump 失败：${e instanceof Error ? e.message : String(e)}`);
  }
  const size = statSync(DUMP_FILE).size;
  const magic = readFileSync(DUMP_FILE).subarray(0, 5).toString('ascii');
  if (size === 0) return fail('dump 文件为空');
  if (magic !== 'PGDMP') return fail(`dump 魔数不是 PGDMP（实际 ${magic}）`);
  log(`ok   pg_dump 产出 ${(size / 1024).toFixed(0)} KB，魔数 PGDMP`);

  try {

    psql('postgres', `CREATE DATABASE "${TMP_DB}"`);
    log(`ok   临时库 ${TMP_DB} 已创建`);

    try {
      runWithStdin('docker', DUMP_FILE, [
        'exec', '-i', CONTAINER, 'pg_restore', '-U', PG_USER, '-d', TMP_DB, '--no-owner',
      ]);
    } catch (e) {

      return fail(`pg_restore 失败：${e instanceof Error ? e.message : String(e)}`);
    }
    log('ok   pg_restore 完成');

    const tables = psql(
      SRC_DB,
      `SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename`,
    )
      .trim()
      .split('\n')
      .filter(Boolean);
    if (tables.length === 0) return fail('源库没有 public 表？');

    let mismatch = 0;
    let checkedRows = 0;
    for (const t of tables) {
      const a = Number(psql(SRC_DB, `SELECT count(*) FROM "${t}"`).trim());
      const b = Number(psql(TMP_DB, `SELECT count(*) FROM "${t}"`).trim());
      checkedRows += a;
      if (a !== b) {
        mismatch++;
        console.error(`  ✗ 表 ${t} 行数不一致：源 ${a} / 恢复 ${b}`);
      }
    }
    if (mismatch > 0) return fail(`${mismatch} 张表行数不一致`);
    log(`ok   ${tables.length} 张表行数全部一致（共 ${checkedRows} 行）`);

    const moneyChecks = [
      ['sales_orders', 'total_amount'],
      ['sales_orders', 'tax_total'],
      ['sale_return_orders', 'return_amount'],
      ['purchase_orders', 'total_amount'],
      ['sales_order_items', 'amount'],
      ['sales_order_items', 'tax_amount'],
    ];
    let moneyMismatch = 0;
    for (const [t, c] of moneyChecks) {
      const q = `SELECT COALESCE(SUM("${c}"),0)::text FROM "${t}"`;
      const a = psql(SRC_DB, q).trim();
      const b = psql(TMP_DB, q).trim();
      if (a !== b) {
        moneyMismatch++;
        console.error(`  ✗ ${t}.${c} 合计不一致：源 ${a} / 恢复 ${b}`);
      }
    }
    if (moneyMismatch > 0) return fail(`${moneyMismatch} 个金额字段合计不一致（数据被截断或精度丢失）`);
    log(`ok   ${moneyChecks.length} 个金额字段合计逐一相等（无截断/精度损失）`);

    const reconcileSqlFile = join(SERVER_ROOT, 'scripts/money-reconcile.sql');
    try {
      execFileSync('docker', ['cp', reconcileSqlFile, `${CONTAINER}:/tmp/reconcile.sql`], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      execFileSync(
        'docker',
        ['exec', CONTAINER, 'psql', '-U', PG_USER, '-d', TMP_DB, '-v', 'ON_ERROR_STOP=1', '-f', '/tmp/reconcile.sql'],
        { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf-8' },
      );
      log('ok   恢复后的库对账十式全部 0 差异（账目自洽）');
    } catch (e) {
      const err = e as { stdout?: { toString(): string }; stderr?: { toString(): string } };
      const out = (err.stdout?.toString() ?? '') + (err.stderr?.toString() ?? '');
      return fail(`恢复后的库对账未通过：${out.trim().split('\n').slice(-4).join(' | ')}`);
    }

    console.log('\ndrill:backup PASS — 备份可恢复、数据完整、账目自洽');
  } finally {

    try {
      psql('postgres', `DROP DATABASE IF EXISTS "${TMP_DB}"`);
      if (existsSync(DUMP_FILE)) rmSync(DUMP_FILE);
      console.log('\n  已清理：临时库与演练 dump 均删除');
    } catch {
      console.error(`  警告：清理未完成，请手动 DROP DATABASE "${TMP_DB}" 并删除 ${DUMP_FILE}`);
    }
  }
}

main().catch((e) => {
  console.error('drill:backup FAIL —', e instanceof Error ? e.message : e);
  process.exit(1);
});
