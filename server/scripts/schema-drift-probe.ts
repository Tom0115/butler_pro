/**
 * schema 手写对象漂移探针（2026-10-28）：把关「登记册 ↔ 真库」钉成门禁。
 *
 * 背景：本仓有 24 个 Prisma schema 表达不了的对象（表达式/部分/trgm 索引、CHECK、
 * 双角色 ACL、pg_trgm），只存在于迁移 raw SQL，丢了 `deploy` 照样绿、静默失效。
 * 早期以为 `prisma migrate diff` 能兜住——**实测它只报 3 条 trgm `DROP INDEX`，
 * 对 lower()/部分唯一、14 条 CHECK、ACL 完全看不见**（不在 schema 建模范围，diff 直接忽略），
 * 靠它只能覆盖 3/24 = 假绿。所以本探针改为**直查 pg_catalog 真库**做双向对账。
 *
 * 判据（任一不满足即非 0 退出）：
 *  1) 对象集合双向相等：库里所有表达式/部分/trgm 索引 + CHECK + 非 plpgsql 扩展
 *     必须与登记册清单完全一致（库里多 = 新迁移加了没登记；清单有库没有 = 丢了）。
 *     role 只做「必须存在」单向校验（系统角色太多，判多余无意义）。
 *  2) ACL / 只增表不变量：每张 public 表 butler_app 有 SELECT；append_only 表 INSERT 有、
 *     UPDATE/DELETE 无、属主 butler_migrate；其余表 DML 齐；所有序列 butler_app 有 USAGE。
 *  3) 登记册自洽：清单每个名字必须出现在文档正文（防止只加清单、忘了写人读表）。
 *
 * 清单来源 = docs/conventions/handwritten-sql.md 的 `handwritten-manifest` 标记块（唯一真源）。
 * 除最后一段 `BEGIN … ROLLBACK` 的唯一性行为断言外只读，不落任何业务数据。
 *
 * 用法：pnpm --filter @butler/server probe:schema [-- --manifest=<path>]
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';

const KIND = ['index', 'check', 'extension', 'role', 'append_only'] as const;
type Kind = (typeof KIND)[number];

// 清单解析下限（解析器失效时静默放过 = 最危险的假绿，必须先红）
// 下限只防「解析器失效 / 清单被清空」的静默放过，故意留有裕度，
// 不要等于当前实际数量——否则正常删减对象会被误报成「解析失败」。
const MIN_COUNT: Record<Kind, number> = {
  index: 6,
  check: 10,
  extension: 1,
  role: 2,
  append_only: 2,
};

function fail(msg: string): never {
  console.error(`probe:schema FAIL — ${msg}`);
  process.exit(1);
}

function resolveConnectionString(): string {
  if (process.env.DATABASE_URL?.startsWith('postgresql://')) return process.env.DATABASE_URL;
  const envFile = readFileSync(join(process.cwd(), '.env'), 'utf-8');
  const line = envFile.split('\n').find((l) => l.startsWith('DATABASE_URL='));
  const url = line?.slice('DATABASE_URL='.length).trim().replace(/^["']|["']$/g, '');
  if (!url?.startsWith('postgresql://')) throw new Error('DATABASE_URL 未配置（process.env 或 server/.env）');
  return url;
}

interface ManifestEntry {
  kind: Kind;
  name: string;
}

function parseManifest(path: string): { entries: ManifestEntry[]; outside: string } {
  const doc = readFileSync(path, 'utf-8');
  const lines = doc.split(/\r?\n/);
  const startIdx = lines.findIndex((l) => l.includes('handwritten-manifest:start'));
  const endIdx = lines.findIndex((l, i) => i > startIdx && l.includes('handwritten-manifest:end'));
  if (startIdx < 0 || endIdx < 0) fail(`清单标记块不完整（缺 handwritten-manifest:start/end）：${path}`);

  const entries: ManifestEntry[] = [];
  for (const raw of lines.slice(startIdx + 1, endIdx)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const kind = parts[0] as Kind;
    if (!KIND.includes(kind)) fail(`清单行 kind 非法（应为 ${KIND.join('/')}）：${raw}`);
    if (parts.length !== 2) fail(`清单行格式错误（应为 "<kind> <name>"）：${raw}`);
    entries.push({ kind, name: parts[1] });
  }

  // 正文 = 去掉清单块后的内容，用于「清单有、表达未提及」自洽校验
  const outside = [...lines.slice(0, startIdx), ...lines.slice(endIdx + 1)].join('\n');
  return { entries, outside };
}

function byKind(entries: ManifestEntry[], kind: Kind): Set<string> {
  return new Set(entries.filter((e) => e.kind === kind).map((e) => e.name));
}

async function main(): Promise<void> {
  const manifestArg = process.argv.slice(2).find((a) => a.startsWith('--manifest='));
  const manifestPath = manifestArg
    ? manifestArg.slice('--manifest='.length)
    : join(import.meta.dirname, '..', '..', 'docs', 'conventions', 'handwritten-sql.md');

  const { entries, outside } = parseManifest(manifestPath);

  // 下限自检
  const counts = Object.fromEntries(KIND.map((k) => [k, entries.filter((e) => e.kind === k).length])) as Record<Kind, number>;
  for (const k of KIND) {
    if (counts[k] < MIN_COUNT[k]) {
      fail(`清单解析到 ${k}=${counts[k]}，低于下限 ${MIN_COUNT[k]}（清单/解析器失效，先修探针或清单）`);
    }
  }

  const errors: string[] = [];

  // 清单自洽：每个名字必须出现在文档正文（不是清单块里）
  for (const e of entries) {
    if (!outside.includes(e.name)) errors.push(`清单登记了 ${e.kind} ${e.name}，但文档正文（人读表）未提及——请把人读表补上`);
  }

  const pool = new Pool({ connectionString: resolveConnectionString() });
  try {
    // role 必须先存在，否则下面 has_table_privilege 会抛错；先单向校验
    const { rows: roleRows } = await pool.query<{ rolname: string }>(`select rolname from pg_roles`);
    const dbRoles = new Set(roleRows.map((r) => r.rolname));
    for (const r of byKind(entries, 'role')) {
      if (!dbRoles.has(r)) errors.push(`role ${r} 在库里不存在（双角色 ACL 没建，应用连不上 / 迁移链会崩）`);
    }
    if (!dbRoles.has('butler_app')) fail('role butler_app 不存在，无法继续 ACL 校验');

    // 1) 手写索引：表达式(indexprs) 或 部分(indpred) 或 gin_trgm
    const { rows: idxRows } = await pool.query<{ index_name: string }>(`
      select idx.relname as index_name
      from pg_index i
      join pg_class idx on idx.oid = i.indexrelid
      join pg_class t   on t.oid = i.indrelid
      join pg_namespace n on n.oid = t.relnamespace
      where n.nspname = 'public'
        and (i.indexprs is not null or i.indpred is not null
             or pg_get_indexdef(i.indexrelid) like '%gin_trgm_ops%')
    `);
    // 2) CHECK 约束（schema 表达不了，全部算手写）
    const { rows: chkRows } = await pool.query<{ conname: string }>(`
      select c.conname
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
      where c.contype = 'c' and n.nspname = 'public'
    `);
    // 3) 非 plpgsql 扩展
    const { rows: extRows } = await pool.query<{ extname: string }>(`select extname from pg_extension where extname <> 'plpgsql'`);

    const compare = (label: string, expected: Set<string>, actual: Set<string>) => {
      const missing = [...expected].filter((x) => !actual.has(x)); // 清单有、库没有 = 丢了
      const extra = [...actual].filter((x) => !expected.has(x)); // 库有、清单没有 = 未登记
      for (const m of missing) errors.push(`${label} ${m}：清单已登记但库里没有（对象被 DROP / 迁移没生效？deploy 不会报错）`);
      for (const x of extra) errors.push(`${label} ${x}：库里有但清单未登记（新迁移偷偷加了手写对象？请登记进 handwritten-sql.md）`);
    };
    compare('index', byKind(entries, 'index'), new Set(idxRows.map((r) => r.index_name)));
    compare('check', byKind(entries, 'check'), new Set(chkRows.map((r) => r.conname)));
    compare('extension', byKind(entries, 'extension'), new Set(extRows.map((r) => r.extname)));

    // 4) 表 + 权限 + 属主
    const { rows: tableRows } = await pool.query<{
      name: string;
      owner: string;
      sel: boolean;
      ins: boolean;
      upd: boolean;
      del: boolean;
    }>(`
      select c.relname as name,
             pg_get_userbyid(c.relowner) as owner,
             has_table_privilege('butler_app', c.oid, 'SELECT') as sel,
             has_table_privilege('butler_app', c.oid, 'INSERT') as ins,
             has_table_privilege('butler_app', c.oid, 'UPDATE') as upd,
             has_table_privilege('butler_app', c.oid, 'DELETE') as del
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
    `);
    const tableMap = new Map(tableRows.map((t) => [t.name, t]));
    const appendOnly = byKind(entries, 'append_only');
    for (const ao of appendOnly) {
      if (!tableMap.has(ao)) errors.push(`append_only 表 ${ao} 在库里不存在（清单与库不一致）`);
    }

    for (const t of tableRows) {
      if (!t.sel) errors.push(`表 ${t.name}：butler_app 缺 SELECT（应用读不到）`);
      if (appendOnly.has(t.name)) {
        if (!t.ins) errors.push(`只增表 ${t.name}：butler_app 缺 INSERT（应用写不进）`);
        if (t.upd || t.del) errors.push(`只增表 ${t.name}：butler_app 竟有 ${[t.upd && 'UPDATE', t.del && 'DELETE'].filter(Boolean).join('/')}（ACL 被放开，可篡改）`);
        if (t.owner !== 'butler_migrate') errors.push(`只增表 ${t.name}：属主是 ${t.owner}，应为 butler_migrate（属主绕过 ACL，坑 79）`);
      } else {
        if (!t.ins || !t.upd || !t.del) errors.push(`业务表 ${t.name}：butler_app 缺 ${[!t.ins && 'INSERT', !t.upd && 'UPDATE', !t.del && 'DELETE'].filter(Boolean).join('/')}（应用写操作会失败）`);
      }
    }

    // 5) 所有序列 butler_app 必须有 USAGE（否则 INSERT 取不到号 = 建单 500）
    const { rows: seqRows } = await pool.query<{ sequencename: string; usage: boolean }>(`
      select sequencename, has_sequence_privilege('butler_app', format('public.%I', sequencename), 'USAGE') as usage
      from pg_sequences where schemaname = 'public'
    `);
    for (const s of seqRows) {
      if (!s.usage) errors.push(`序列 ${s.sequencename}：butler_app 缺 USAGE（INSERT 取不到 nextval 会 500）`);
    }

    // 6) 商品外键的删除策略（2026-11-04 商品域审查 F5）：引用 products 的外键**除价格史外必须 RESTRICT**。
    // 删除策略不在 Prisma schema 的可读处（默认行为靠"没写 onDelete"表达），迁移里写错一个
    // SET NULL 就能让「删商品 → 单据行静默退化成自定义行 / 赊账脱离聚合」（坑 87 客户外键同型事故）。
    // 期望值写死在此：多一张引用表也必须先来登记，等于强制一次人工决策
    const PRODUCT_FK_POLICY: Record<string, 'r' | 'c'> = {
      inventories: 'r',
      inventory_records: 'r',
      stocktaking_items: 'r',
      purchase_items: 'r',
      sales_order_items: 'r',
      sale_return_items: 'r',
      // 价格史随商品级联删除：D2 的追溯兜底在 operation_logs（REQUIREMENTS 第 5 节）
      product_price_history: 'c',
    };
    const { rows: fkRows } = await pool.query<{ table_name: string; conname: string; confdeltype: string }>(`
      select t.relname as table_name, c.conname, c.confdeltype
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_class r on r.oid = c.confrelid
      join pg_namespace n on n.oid = t.relnamespace
      where c.contype = 'f' and n.nspname = 'public' and r.relname = 'products'
    `);
    const POLICY_NAMES: Record<string, string> = { r: 'RESTRICT', c: 'CASCADE', n: 'SET NULL', d: 'SET DEFAULT', a: 'NO ACTION' };
    const fkSeen = new Set<string>();
    for (const fk of fkRows) {
      fkSeen.add(fk.table_name);
      const want = PRODUCT_FK_POLICY[fk.table_name];
      if (want === undefined) {
        errors.push(
          `外键 ${fk.conname}（${fk.table_name} → products）：新增的引用表未登记删除策略，请在本探针 PRODUCT_FK_POLICY 里显式决策（RESTRICT/CASCADE）`,
        );
      } else if (fk.confdeltype !== want) {
        errors.push(
          `外键 ${fk.conname}（${fk.table_name} → products）：ON DELETE 是 ${POLICY_NAMES[fk.confdeltype] ?? fk.confdeltype}，应为 ${POLICY_NAMES[want]}（写错策略 = 删除时静默改动单据数据）`,
        );
      }
    }
    for (const table of Object.keys(PRODUCT_FK_POLICY)) {
      if (!fkSeen.has(table)) {
        errors.push(`外键：${table}.product_id → products 不存在（FK 被删掉了？删除保护会退化成应用层 check-then-act）`);
      }
    }

    // 6) 根级分类同名唯一：两条部分唯一索引的**行为**断言（清单只证明索引在，
    //    这里证明它真的挡得住；整段包在 BEGIN … ROLLBACK 里，不落任何数据）
    {
      const probeName = `__schema_probe_${Date.now().toString(36)}`;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          'INSERT INTO categories (name, parent_id, sort_order, updated_at) VALUES ($1, NULL, 0, now())',
          [probeName],
        );
        let rejected = false;
        try {
          // 只改大小写：命中的应是 categories_name_root_lower_key
          await client.query(
            'INSERT INTO categories (name, parent_id, sort_order, updated_at) VALUES ($1, NULL, 0, now())',
            [probeName.toUpperCase()],
          );
        } catch (e) {
          rejected = (e as { code?: string }).code === '23505';
        }
        await client.query('ROLLBACK');
        if (!rejected) {
          errors.push(
            '一级分类同名唯一失效：同名大小写变体未被 23505 拒绝（categories_name_root_lower_key 丢了？）',
          );
        }
      } finally {
        client.release();
      }
    }

    if (errors.length) {
      console.error(`probe:schema FAIL — 发现 ${errors.length} 处不一致：`);
      for (const e of errors) console.error('  - ' + e);
      process.exit(1);
    }

    console.log(
      `probe:schema PASS — 手写对象与登记册一致：index=${counts.index} check=${counts.check} extension=${counts.extension} role=${counts.role} append_only=${counts.append_only}；` +
        `${tableRows.length} 张表 ACL 正常、${seqRows.length} 个序列 USAGE 正常、${fkRows.length} 条商品外键策略正确`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => fail(`执行失败：${err instanceof Error ? err.message : String(err)}`));
