// 契约漂移守护（挂 pnpm lint；2026-10-24，契约与常量治理第一刀）
// 规则一：错误码字面量禁散写——server/client 生产代码里出现与 api-contracts
//          errors.ts 叶子值同形的字符串字面量即红（应 import ERR.*）。
//          背景：铁律 3/4 早已禁止，但无自动检查时存量悄悄积累（本次收口前 6 处，
//          全在 client：网络层兜底 2、商品表单防重弹窗 1、销售/退货明细校验 2）。
//          字面量与 ERR.* 的差别在"契约改值时谁会红"：散写处静默漂移、比对端
//          永远不等（坑 102 同族——契约改动必须让所有消费方一起过编译/过检）。
// 豁免：e2e/（断言用字面量是合理测试姿势——契约值变了断言必须红给人工确认，
//          用常量反而静默跟随、掩盖前后端不一致）；*.test.ts（同理）；
//          generated/、契约包自身（值的发生地）。
// 只查含下划线的错误码（OK 等纯词不查——'OK' 同形误报面大且无漂移风险）。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const SCAN_ROOTS = [join(ROOT, 'server', 'src'), join(ROOT, 'client', 'src')];

// 从 errors.ts 提取叶子值：ERR 对象树里 `KEY: 'VALUE'` 行（value 含下划线才算错误码）
const errorsSrc = readFileSync(
  join(ROOT, 'packages', 'api-contracts', 'src', 'core', 'errors.ts'),
  'utf8',
);
const leafValues = new Set();
// 值后允许行尾注释（MONEY_INVALID 等两处带说明，正则须兼容否则静默漏检）
for (const m of errorsSrc.matchAll(/^\s+[A-Z_]+: '([A-Z][A-Z0-9]*_[A-Z0-9_]+)',\s*(\/\/.*)?$/gm)) {
  leafValues.add(m[1]);
}
if (leafValues.size < 30) {
  console.error(`[check-contract-drift] errors.ts 只解析到 ${leafValues.size} 个叶子值（应 ≥30），解析器失效，检查脚本本身要修`);
  process.exit(1);
}

const violations = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === 'generated' || name === 'node_modules') continue;
      walk(p);
    } else if (/\.(ts|vue)$/.test(name) && !/\.test\.ts$/.test(name)) {
      const text = readFileSync(p, 'utf8');
      const rel = relative(ROOT, p).replace(/\\/g, '/');
      text.split(/\r?\n/).forEach((line, i) => {
        for (const m of line.matchAll(/['"]([A-Z][A-Z0-9]*_[A-Z0-9_]+)['"]/g)) {
          if (leafValues.has(m[1])) {
            violations.push(
              `${rel}:${i + 1} 错误码字面量 '${m[1]}' 散写（应 import { ERR } from '@butler/api-contracts' 用 ERR 路径引用；契约改值时散写处静默漂移）`,
            );
          }
        }
      });
    }
  }
}

for (const root of SCAN_ROOTS) walk(root);

if (violations.length) {
  console.error(`[check-contract-drift] ${violations.length} 处违规：`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log(`[check-contract-drift] clean（${leafValues.size} 个错误码叶子值，零散写）`);
