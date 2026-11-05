// CRUD 骨架守护（挂 pnpm lint）：把「写命令九段」里最容易被手滑删掉、而单测/探针都发现不了的那几行钉住。
// 判据是一条：删掉 CAS 的 version、把 opLog 挪出事务、去掉 businessTxOptions()/applyStatementBudget()、
// 或把幂等回填挪出事务——本检查必红。它只检查方法体里还有没有这些结构，不判断写法优劣；
// 有意重构（比如换掉事务封装）时改 REGISTRY 是一步显式动作，而不是让门禁静默放行。
//
// 为什么不做成「扫描所有 service」：判定「这是不是一个写方法」的启发式一定会误伤（ensure/options/list 都有写）。
// 采用白名单登记：新增一个照抄模板的域时，把它登记进来，正是我们希望发生的动作。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');

const TX = [/\$transaction\(async \(tx\)/, '写操作必须包在 $transaction 里'];
const TX_OPTS = [/businessTxOptions\(\)/, '事务必须传 businessTxOptions()（等待/超时上界）'];
const BUDGET = [/applyStatementBudget\(tx\)/, '事务开头必须 applyStatementBudget(tx)'];
const AUDIT_TX = [/\{ tx \}/, '审计必须与写同事务（opLog.log(entry, { tx })）'];
const COMPLETE_TX = [/completeIdempotency\(tx,/, '幂等回填必须在事务内（completeIdempotency(tx, …)）'];

const REGISTRY = [
  {
    file: 'server/src/modules/product/master-data/master-data-brand.service.ts',
    methods: {
      create: [TX, TX_OPTS, BUDGET, AUDIT_TX, COMPLETE_TX],
      update: [
        TX,
        TX_OPTS,
        BUDGET,
        [/where: \{ id: BigInt\(dto\.id\), version: dto\.version \}/, 'CAS 的 where 必须同时带 id 与 version'],
        AUDIT_TX,
        COMPLETE_TX,
      ],
      delete: [
        [/version: dto\.version/, '删除必须 CAS（where 带 version）'],
        TX,
        TX_OPTS,
        BUDGET,
        AUDIT_TX,
        [/completeIdempotency\((?:tx|this\.prisma),/, '幂等回填必须发生（事务内或全跳过分支）'],
      ],
      batchStatus: [TX, TX_OPTS, BUDGET, AUDIT_TX, COMPLETE_TX],
      // ensure 的语义是「取到或建出来」，重放命中已有行返回 created:false 是如实回答，故不登记 COMPLETE_TX（豁免见 crud.md §3）
      ensure: [TX, TX_OPTS, BUDGET, AUDIT_TX],
      batchDelete: [
        [/FOR NO KEY UPDATE/, '删除前必须先锁读候选行（FOR NO KEY UPDATE），否则并发双删的计数对不上'],
        TX,
        TX_OPTS,
        BUDGET,
        AUDIT_TX,
        [/completeIdempotency\((?:tx|this\.prisma),/, '部分成功结果必须随事务回填'],
      ],
    },
  },
  {
    file: 'server/src/modules/product/master-data/master-data-unit.service.ts',
    // 单位没有 ensure（商品表单里是纯下拉），也没有 remark/searchToken：模板同构但字段面更小
    methods: {
      create: [TX, TX_OPTS, BUDGET, AUDIT_TX, COMPLETE_TX],
      update: [
        TX,
        TX_OPTS,
        BUDGET,
        [/where: \{ id: BigInt\(dto\.id\), version: dto\.version \}/, 'CAS 的 where 必须同时带 id 与 version'],
        AUDIT_TX,
        COMPLETE_TX,
      ],
      delete: [
        [/version: dto\.version/, '删除必须 CAS（where 带 version）'],
        TX,
        TX_OPTS,
        BUDGET,
        AUDIT_TX,
        [/completeIdempotency\((?:tx|this\.prisma),/, '幂等回填必须发生（事务内或全跳过分支）'],
      ],
      batchStatus: [TX, TX_OPTS, BUDGET, AUDIT_TX, COMPLETE_TX],
      batchDelete: [
        [/FOR NO KEY UPDATE/, '删除前必须先锁读候选行（FOR NO KEY UPDATE），否则并发双删的计数对不上'],
        TX,
        TX_OPTS,
        BUDGET,
        AUDIT_TX,
        [/completeIdempotency\((?:tx|this\.prisma),/, '部分成功结果必须随事务回填'],
      ],
    },
  },
];

function methodBody(text, name) {
  const re = /^ {2}(?:async )?([A-Za-z_$][\w$]*)\(/gm;
  const starts = [];
  let m;
  while ((m = re.exec(text))) starts.push({ name: m[1], index: m.index });
  const at = starts.findIndex((s) => s.name === name);
  if (at < 0) return null;
  const end = at + 1 < starts.length ? starts[at + 1].index : text.length;
  return text.slice(starts[at].index, end);
}

const violations = [];
let checked = 0;

for (const entry of REGISTRY) {
  const text = readFileSync(join(ROOT, entry.file), 'utf8');
  for (const [name, rules] of Object.entries(entry.methods)) {
    const body = methodBody(text, name);
    if (body === null) {
      violations.push(`${entry.file}: 找不到方法 ${name}（改名/删除方法时必须同步登记）`);
      continue;
    }
    checked += 1;
    for (const [re, why] of rules) {
      if (!re.test(body)) violations.push(`${entry.file} → ${name}(): 缺少 ${why}`);
    }
  }
}

if (violations.length) {
  console.error(`[check-crud] ${violations.length} 处骨架缺失：`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log(`[check-crud] clean（${checked} 个写方法的九段骨架完整）`);
