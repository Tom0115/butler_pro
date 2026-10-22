/**
 * 备份恢复演练（2026-10-22）：`pnpm drill:backup`
 *
 * 为什么需要：`backup.sh` 只证明了"能产出一个魔数为 PGDMP 的文件"——**没证明
 * 能恢复回来**。备份不可恢复 = 没有备份，而且这种失效只在真正需要它的时候
 * 才被发现（那时已经晚了）。本脚本做一次完整演练：
 *
 *   1) pg_dump（与生产同一命令：-Fc custom format）
 *   2) 建一个**临时库**，pg_restore 进去
 *   3) 逐表比对「行数」与「关键金额合计」，任何一项不一致即失败
 *   4) 跑对账十式（确认恢复后的库账目仍自洽，不是一堆能查但算不对的数据）
 *   5) 删掉临时库与 dump 文件（演练不留痕）
 *
 * 只读源库（dump 不改数据），所有写操作都在临时库里。
 * 用法：pnpm drill:backup   （需 dev PG 在线）
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';

// SERVER_ROOT = server/ 目录（本脚本在 server/scripts/ 下）；REPO_ROOT = 仓库根。
// 两者都要用：dump 目录落在 server/backups（脚本运行时 cwd 通常是 server/），
// 对账 SQL 在 server/scripts/（即 SERVER_ROOT 下），不要重复拼 server/。
const SERVER_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = join(SERVER_ROOT, '..');
const CONTAINER = process.env.PG_CONTAINER ?? 'butler-postgres';
const SRC_DB = process.env.PG_DB ?? 'butler';
const PG_USER = process.env.PG_USER ?? 'butler';
const TMP_DB = `butler_restore_drill_${Date.now()}`;
const DUMP_DIR = join(ROOT, 'backups');
const DUMP_FILE = join(DUMP_DIR, `drill-${Date.now()}.dump`);

const log = (m) => console.log(`  ${m}`);
const fail = (m) => {
  console.error(`\ndrill:backup FAIL — ${m}`);
  process.exitCode = 1;
};

/** 在容器内跑 psql/pg_dump/pg_restore，返回 stdout */
function dockerExec(args, opts = {}) {
  return execFileSync('docker', ['exec', ...(opts.stdin ? ['-i'] : []), CONTAINER, ...args], {
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
    ...opts,
  });
}

/**
 * 带 stdout 重定向执行（跨平台）。
 * 不能用宿主 bash：Windows 上 `bash` 是 WSL relay，`execvpe(/bin/bash)` 直接失败
 * （实测）。统一走 cmd /c（与 scripts/backup.ps1 同方案），Linux 下 cmd 不存在时
 * 回退 sh。
 */
/**
 * 带 stdout 重定向执行（跨平台）。
 * 不能用宿主 bash：Windows 上 `bash` 是 WSL relay，execvpe(/bin/bash) 直接失败（实测）。
 * 也不用 cmd /c：引号+盘符路径经 cmd 再解析会报"文件名语法不正确"（实测）。
 * 正解：直接用 Node 的 stdio 文件描述符——由操作系统打开文件句柄传给子进程，
 * 不经过任何 shell 解析，路径原样生效。
 */
function runWithRedirect(command, outFile, splitArgs) {
  const { writeFileSync, openSync, closeSync } = require('node:fs');
  void writeFileSync;
  const fd = openSync(outFile, 'w');
  try {
    execFileSync(command, splitArgs, { stdio: ['ignore', fd, 'pipe'] });
  } finally {
    closeSync(fd);
  }
}

/** stdin 喂文件（pg_restore）：同样用文件描述符，避开 shell 解析。
 *  stdout/stderr 必须捕获（'pipe'）——否则失败时拿不到诊断信息，只剩一句"未通过"。 */
function runWithStdin(command, inFile, splitArgs) {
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

function psql(db, sql, user = PG_USER) {
  return dockerExec(['psql', '-U', user, '-d', db, '-tA', '-v', 'ON_ERROR_STOP=1', '-c', sql]);
}

async function main() {
  console.log(`备份恢复演练：${SRC_DB} → ${TMP_DB}\n`);

  // ---------- 0) 前置：容器在跑 ----------
  try {
    dockerExec(['pg_isready', '-U', PG_USER, '-d', SRC_DB]);
    log(`ok   容器 ${CONTAINER} 可达`);
  } catch {
    return fail(`容器 ${CONTAINER} 不可达（先 pnpm db:up）`);
  }

  // ---------- 1) pg_dump（与生产同命令）----------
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
    // ---------- 2) 建临时库并恢复 ----------
    psql('postgres', `CREATE DATABASE "${TMP_DB}"`);
    log(`ok   临时库 ${TMP_DB} 已创建`);

    try {
      runWithStdin('docker', DUMP_FILE, [
        'exec', '-i', CONTAINER, 'pg_restore', '-U', PG_USER, '-d', TMP_DB, '--no-owner',
      ]);
    } catch (e) {
      // pg_restore 对"已存在的对象"会返回非 0 但数据已导入；此处是空库，非 0 即真失败
      return fail(`pg_restore 失败：${e instanceof Error ? e.message : String(e)}`);
    }
    log('ok   pg_restore 完成');

    // ---------- 3) 逐表行数比对 ----------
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

    // ---------- 4) 金额合计比对（行数一致不代表值没被截断/改精度）----------
    const moneyChecks = [
      ['sales_orders', 'total_amount'],
      ['sales_orders', 'tax_total'],
      ['sale_return_orders', 'return_amount'],
      ['purchase_orders', 'total_amount'],
      ['sales_order_items', 'amount'],
      ['sales_order_items', 'tax_amount'],
      ['payments', 'amount'],
      ['opening_debts', 'amount'],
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

    // ---------- 5) 恢复后的库跑对账十式（账目仍自洽）----------
    // 对账：把 SQL 拷进容器再用 -f 执行（比 stdin 管道稳——`-f -` 读 stdin 在某些
    // 组合下读不到内容，表现为"对账未通过但无任何差异输出"，实测踩过）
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
      const out = (e?.stdout?.toString?.() ?? '') + (e?.stderr?.toString?.() ?? '');
      return fail(`恢复后的库对账未通过：${out.trim().split('\n').slice(-4).join(' | ')}`);
    }

    console.log('\ndrill:backup PASS — 备份可恢复、数据完整、账目自洽');
  } finally {
    // ---------- 6) 清理：删临时库与 dump ----------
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
