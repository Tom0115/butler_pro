
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Pool } from 'pg';
import { normalizeForDup } from '../src/common/utils/name-dup.js';

const KIND = ['index', 'check', 'extension', 'role', 'append_only'] as const;
type Kind = (typeof KIND)[number];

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
    : join(import.meta.dirname, '..', '..', 'docs', 'conventions', 'database.md');

  const { entries, outside } = parseManifest(manifestPath);

  const counts = Object.fromEntries(KIND.map((k) => [k, entries.filter((e) => e.kind === k).length])) as Record<Kind, number>;
  for (const k of KIND) {
    if (counts[k] < MIN_COUNT[k]) {
      fail(`清单解析到 ${k}=${counts[k]}，低于下限 ${MIN_COUNT[k]}（清单/解析器失效，先修探针或清单）`);
    }
  }

  const errors: string[] = [];

  for (const e of entries) {
    if (!outside.includes(e.name)) errors.push(`清单登记了 ${e.kind} ${e.name}，但文档正文（人读表）未提及——请把人读表补上`);
  }

  const pool = new Pool({ connectionString: resolveConnectionString() });
  try {

    const { rows: roleRows } = await pool.query<{ rolname: string }>(`select rolname from pg_roles`);
    const dbRoles = new Set(roleRows.map((r) => r.rolname));
    for (const r of byKind(entries, 'role')) {
      if (!dbRoles.has(r)) errors.push(`role ${r} 在库里不存在（双角色 ACL 没建，应用连不上 / 迁移链会崩）`);
    }
    if (!dbRoles.has('butler_app')) fail('role butler_app 不存在，无法继续 ACL 校验');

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

    const { rows: chkRows } = await pool.query<{ conname: string }>(`
      select c.conname
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
      where c.contype = 'c' and n.nspname = 'public'
    `);

    const { rows: extRows } = await pool.query<{ extname: string }>(`select extname from pg_extension where extname <> 'plpgsql'`);

    const compare = (label: string, expected: Set<string>, actual: Set<string>) => {
      const missing = [...expected].filter((x) => !actual.has(x));
      const extra = [...actual].filter((x) => !expected.has(x));
      for (const m of missing) errors.push(`${label} ${m}：清单已登记但库里没有（对象被 DROP / 迁移没生效？deploy 不会报错）`);
      for (const x of extra) errors.push(`${label} ${x}：库里有但清单未登记（新迁移偷偷加了手写对象？请登记进 database.md）`);
    };
    compare('index', byKind(entries, 'index'), new Set(idxRows.map((r) => r.index_name)));
    compare('check', byKind(entries, 'check'), new Set(chkRows.map((r) => r.conname)));
    compare('extension', byKind(entries, 'extension'), new Set(extRows.map((r) => r.extname)));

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

    const { rows: seqRows } = await pool.query<{ sequencename: string; usage: boolean }>(`
      select sequencename, has_sequence_privilege('butler_app', format('public.%I', sequencename), 'USAGE') as usage
      from pg_sequences where schemaname = 'public'
    `);
    for (const s of seqRows) {
      if (!s.usage) errors.push(`序列 ${s.sequencename}：butler_app 缺 USAGE（INSERT 取不到 nextval 会 500）`);
    }

    const PRODUCT_FK_POLICY: Record<string, 'r' | 'c'> = {
      inventories: 'r',
      inventory_records: 'r',
      stocktaking_items: 'r',
      purchase_items: 'r',
      sales_order_items: 'r',
      sale_return_items: 'r',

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

    {
      const probeName = `__schema_probe_${Date.now().toString(36)}`;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          'INSERT INTO categories (name, name_norm, parent_id, sort_order, updated_at) VALUES ($1, $2, NULL, 0, now())',
          [probeName, normalizeForDup(probeName)],
        );
        let rejected = false;
        try {

          await client.query(
            'INSERT INTO categories (name, name_norm, parent_id, sort_order, updated_at) VALUES ($1, $2, NULL, 0, now())',
            [probeName.toUpperCase(), normalizeForDup(probeName.toUpperCase())],
          );
        } catch (e) {
          rejected = (e as { code?: string }).code === '23505';
        }
        await client.query('ROLLBACK');
        if (!rejected) {
          errors.push(
            '一级分类同名唯一失效：同名大小写变体未被 23505 拒绝（categories_name_root_norm_key 丢了？）',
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
