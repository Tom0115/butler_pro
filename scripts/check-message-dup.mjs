// 文案单源守护（挂 pnpm lint）
// 规则：同一「错误码 + 中文文案」在 server 生产码跨 ≥2 个文件出现即红——
//   两条写路径（断言/兜底/CAS）各写一遍必然漂移（先例：sale-fk-guard 与
//   lock-customer 逐字复制，2026-11-25 收口为 CUSTOMER_NOT_FOUND_ON_WRITE 单源）。
//   收敛方向见 docs/conventions/backend.md「文案单源口径」：文案跟决策走，
//   跨文件复用一律收成 { code, message } 条目随判定件导出。
// 豁免：*.test.ts（断言用字面量是合理测试姿势，同 check-contract-drift）；
//   generated/；同文件内重复不拦（product-reference 断言与 FK 映射同句是既定风格）；
//   纯变量拼接（disabledMessage 调用）无字面量，天然不涉。
// 配对形态四种：new BizException(ERR.X, '中文' | `中文`) 与 { code: ERR.X, message: '中文' | `中文` }；
//   模板串按源码骨架逐字比对（`商品 ${i.productId} 不存在` 两处同形即红），
//   插值表达式名不同的两条文案视为不同句，不拦。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SCAN_ROOT = join(ROOT, 'server', 'src');

const files = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === 'generated' || name === 'node_modules') continue;
      walk(p);
    } else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) {
      files.push(p);
    }
  }
}
walk(SCAN_ROOT);

const HAS_HAN = /[\u4e00-\u9fff]/;
const SHAPES = [
  /new\s+BizException\(\s*(ERR\.[A-Z_]+(?:\.[A-Z_0-9]+)+)\s*,\s*'([^']*)'/g,
  /new\s+BizException\(\s*(ERR\.[A-Z_]+(?:\.[A-Z_0-9]+)+)\s*,\s*`([^`]*)`/g,
  /code:\s*(ERR\.[A-Z_]+(?:\.[A-Z_0-9]+)+)\s*,\s{0,40}message:\s*'([^']*)'/g,
  /code:\s*(ERR\.[A-Z_]+(?:\.[A-Z_0-9]+)+)\s*,\s{0,40}message:\s*`([^`]*)`/g,
];

const byKey = new Map();
for (const p of files) {
  const text = readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const rel = relative(ROOT, p).replace(/\\/g, '/');
  for (const shape of SHAPES) {
    for (const m of text.matchAll(shape)) {
      const code = m[1];
      const message = m[2];
      if (!HAS_HAN.test(message)) continue;
      const key = `${code}\u0001${message}`;
      if (!byKey.has(key)) byKey.set(key, new Map());
      const hits = byKey.get(key);
      hits.set(rel, (hits.get(rel) ?? 0) + 1);
    }
  }
}

const violations = [];
for (const [key, hits] of byKey) {
  if (hits.size < 2) continue;
  const [code, message] = key.split('\u0001');
  violations.push(
    `「${code} + ${message}」跨 ${hits.size} 个文件重复：${[...hits.keys()].join(' + ')}（收成条目随判定件导出，口径见 backend.md「文案单源口径」）`,
  );
}

if (violations.length) {
  console.error(`[check-message-dup] ${violations.length} 组跨文件重复文案：`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log(`[check-message-dup] clean（${files.length} 个生产文件，零跨文件重复文案）`);
