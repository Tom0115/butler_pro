// CRUD 骨架守护（挂 pnpm lint）：把「写命令九段」里最容易被手滑删掉、而单测/探针都发现不了的那几行钉住。
// 判据是一条：删掉 CAS 的 version、把 opLog 挪出事务、绕开 withBusinessTx/withWriteTx 内核——本检查必红。
// 它只检查方法体里还有没有这些结构，不判断写法优劣；
// 有意重构（比如换掉事务封装）时改 REGISTRY 是一步显式动作，而不是让门禁静默放行。
//
// 为什么不做成「扫描所有 service」：判定「这是不是一个写方法」的启发式一定会误伤（ensure/options/list 都有写）。
// 采用白名单登记：新增一个照抄模板的域时，把它登记进来，正是我们希望发生的动作。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');

const TX = [/\$transaction\(async \(tx\)/, '写操作必须包在 $transaction 里'];
// 业务事务内核 transaction.ts 统一 maxWait 2s / timeout 31s（> 连接级 statement_timeout=30s）+ 并发重试；
// 写方法统一走 common/crud 的 withWriteTx（withBusinessTx + guardDb）。方法体里看不到这些是对的（封装在核心里），
// 所以这里改判「有没有走内核」，而内核本身由下面的条目单独钉住——否则把封装删了没人发现。
const WRITE_TX = [
  /withWriteTx\(/,
  '写操作必须包在 withWriteTx 里（事务 + guardDb）',
];
const WRITE_BUSINESS_TX = [
  /withBusinessTx\(/,
  '事务必须走 withBusinessTx（统一事务超时与并发重试）',
];
const AUDIT_TX = [/\{ tx \}/, '审计必须与写同事务（opLog.log(entry, { tx })）'];
const SALE_AUDIT_TX = [/logSaleAction\(\s*this\.opLog,\s*operator,\s*tx,/, '审计必须与写同事务（logSaleAction 以 tx 调用）'];
const SALE_RETURN_AUDIT_TX = [/logSaleReturnAction\(\s*this\.opLog,\s*operator,\s*tx,/, '审计必须与写同事务（logSaleReturnAction 以 tx 调用）'];
const ARCHIVE_SNAPSHOT = [
  /snapshot:\s*\w*AuditSnapshot\(/,
  '档案类 create/单删审计必须带基线快照（detail: { snapshot: xAuditSnapshot(row) }，三类两形规范）',
];
// 分类/结构树域的事务入口是 withStructureLock（咨询锁 + 事务参数都在里面），方法体里看不到 $transaction
const STRUCT = [/withStructureLock\(async \(tx\)/, '结构写必须走 withStructureLock（咨询锁串行化 + 统一事务参数）'];

const REGISTRY = [
  {
    file: 'server/src/common/db/transaction.ts',
    fileRules: [
      [/\$transaction\(/, '业务事务必须仍由本内核发起（裸写 $transaction 会把 5s 硬编码带回各处）'],
      [/runWithConcurrencyRetry\(/, '事务必须包并发重试（P2010/P2034 序列化失败重试）'],
      [/timeout: 31_000/, '事务默认超时必须 > 连接级 statement_timeout=30s（保证 57014 先于 P2028 触发）'],
    ],
    methods: {},
  },
  {
    file: 'server/src/common/crud/write-tx.ts',
    fileRules: [
      WRITE_BUSINESS_TX,
      [/guardDb\(/, 'withWriteTx 必须用 guardDb 包整段（错误翻译的单一出口）'],
    ],
    methods: {},
  },
  {
    file: 'server/src/common/crud/cas.ts',
    fileRules: [
      [/assertCasVersion\(/, '更新前必须比对 version（assertCasVersion：不存在→NOT_FOUND，不符→VERSION_CONFLICT）'],
      [/id: args\.id, version: args\.expectedVersion/, 'CAS 的 where 必须同时带 id 与 version'],
      [/version: \{ increment: 1 \}/, '写入必须自增 version，旧令牌随即失效'],
      [/requireCasRow\(/, '空数组必须走 requireCasRow（区分已删/被并发改，带 currentVersion）'],
    ],
    methods: {},
  },
  {
    file: 'server/src/common/crud/row-delete.ts',
    fileRules: [
      WRITE_TX,
      [/assertCasVersion\(/, '单条删除必须先比 version（不存在/冲突分别报码）'],
      [/module: spec\.module/, '审计模块必须由调用方传入（品牌/单位/客户不同）'],
      [/code: spec\.inUseCode/, '删除冲突错误码必须由调用方传入'],
      AUDIT_TX,
    ],
    methods: {},
  },
  {
    file: 'server/src/common/crud/batch-delete.ts',
    fileRules: [
      WRITE_TX,
      [/ORDER BY id FOR UPDATE/, '批量删除的候选行锁必须是 ORDER BY id FOR UPDATE（按 id 升序锁，挡住并发新增子记录）'],
      [/inUseReasons\(aliveIds, tx\)/, '锁后必须做引用复核（锁内权威判定，跳过语义才准）'],
      [/module: spec\.module/, '审计模块必须由调用方传入（品牌/单位/客户不同）'],
      [/code: spec\.inUseCode/, '删除冲突错误码必须由调用方传入'],
      AUDIT_TX,
    ],
    methods: {},
  },
  {
    file: 'server/src/common/crud/batch-status.ts',
    fileRules: [
      WRITE_TX,
      [/module: spec\.module/, '审计模块必须由调用方传入（品牌/单位/客户不同）'],
      AUDIT_TX,
    ],
    methods: {},
  },
  {
    file: 'server/src/modules/product/dictionaries/brand.service.ts',
    methods: {
      create: [WRITE_TX, AUDIT_TX, ARCHIVE_SNAPSHOT],
      update: [
        WRITE_TX,
        [/updateWithCas\(/, '写命令必须走 updateWithCas（内核统一钉住 CAS where、version 递增、空数组回查）'],
        AUDIT_TX,
      ],
      delete: [
        [/version: dto\.version/, '删除必须把 version 交给通用删除内核'],
        [/runRowDelete[(<]/, '删除必须走通用行级删除内核（事务/审计/CAS 在内核钉住）'],
      ],
      batchStatus: [[/runBatchStatus\(/, '批量启停必须走通用批量启停内核']],
      batchDelete: [
        [/table: 'brands'/, '批量删除必须声明 brands 表'],
        [/runBatchDelete\(/, '批量删除必须走通用批量删除内核'],
      ],
    },
  },
  {
    file: 'server/src/modules/customer/customer.service.ts',
    methods: {
      create: [WRITE_TX, AUDIT_TX, ARCHIVE_SNAPSHOT],
      update: [
        WRITE_TX,
        [/updateWithCas\(/, '写命令必须走 updateWithCas（内核统一钉住 CAS where、version 递增、空数组回查）'],
        AUDIT_TX,
      ],
      delete: [
        [/version: dto\.version/, '删除必须把 version 交给通用删除内核'],
        [/runRowDelete[(<]/, '删除必须走通用行级删除内核（事务/审计/CAS 在内核钉住）'],
      ],
      batchStatus: [[/runBatchStatus\(/, '批量启停必须走通用批量启停内核']],
      ensure: [WRITE_TX, AUDIT_TX, ARCHIVE_SNAPSHOT],
      batchDelete: [
        [/table: 'customers'/, '批量删除必须声明 customers 表'],
        [/runBatchDelete\(/, '批量删除必须走通用批量删除内核'],
      ],
    },
  },
  {
    file: 'server/src/modules/product/dictionaries/unit.service.ts',
    // 单位没有 ensure（商品表单里是纯下拉），也没有 remark/searchToken：模板同构但字段面更小
    methods: {
      create: [WRITE_TX, AUDIT_TX, ARCHIVE_SNAPSHOT],
      update: [
        WRITE_TX,
        [/updateWithCas\(/, '写命令必须走 updateWithCas（内核统一钉住 CAS where、version 递增、空数组回查）'],
        AUDIT_TX,
      ],
      delete: [
        [/version: dto\.version/, '删除必须把 version 交给通用删除内核'],
        [/runRowDelete[(<]/, '删除必须走通用行级删除内核（事务/审计/CAS 在内核钉住）'],
      ],
      batchStatus: [[/runBatchStatus\(/, '批量启停必须走通用批量启停内核']],
      batchDelete: [
        [/table: 'units'/, '批量删除必须声明 units 表'],
        [/runBatchDelete\(/, '批量删除必须走通用批量删除内核'],
      ],
    },
  },
  {
    file: 'server/src/modules/product/dictionaries/category.service.ts',
    // 分类是结构树：事务参数与咨询锁统一收在 withStructureLock 里，方法体里只有 STRUCT；
    // 没有批量端点、也没有 ensure（树是全量快照，不需要按 id 单取详情）。
    fileRules: [
      // 事务 + guardDb 收在 withWriteTx 里（withStructureLock 调它）
      WRITE_TX,
      [/pg_advisory_xact_lock/, '结构写必须在事务内拿咨询锁（防并发成环/超深）'],
      [/set_config\('lock_timeout'/, '等锁必须设 lock_timeout（否则抢锁陪着跑到事务超时、占满连接池）'],
    ],
    methods: {
      create: [STRUCT, AUDIT_TX],
      update: [
        STRUCT,
        [/where: \{ id, version: dto\.version \}/, 'CAS 的 where 必须同时带 id 与 version'],
        AUDIT_TX,
      ],
      delete: [
        STRUCT,
        // 结构写全在咨询锁内串行化，「比版本 → 删除」之间没有窗口，因此锁内比对比 CAS WHERE 更直接
        [/assertCasVersion\(/, '删除必须比对 version（锁内 assertCasVersion，结构写已串行化）'],
        AUDIT_TX,
      ],
    },
  },
  {
    // 商品域：只剩 delete（create/update/updatePrice 已迁到独立 service）
    file: 'server/src/modules/product/item/product-delete.service.ts',
    fileRules: [
      [/withWriteTx\(/, '写事务必须走 withWriteTx（事务参数、预算下推、整段 guardDb 都在里面）'],
    ],
    methods: {
      delete: [
        WRITE_TX,
        // 删除的预检（存在性 / 引用 / 库存）必须搬进事务，且版本先判：错误先报版本冲突，不再烧引用查询
        [/assertCasVersion\(/, '删除必须先比对 version（assertCasVersion，在事务内、引用预检之前）'],
        AUDIT_TX,
        ARCHIVE_SNAPSHOT,
      ],
    },
  },
  {
    file: 'server/src/modules/product/item/product-create.service.ts',
    fileRules: [
      WRITE_TX,
      AUDIT_TX,
    ],
    methods: {
      create: [
        [/this\.createWithCode\(/, 'create 必须走 createWithCode（事务体）'],
        ARCHIVE_SNAPSHOT,
      ],
    },
  },
  {
    file: 'server/src/modules/product/item/product-update.service.ts',
    fileRules: [
      WRITE_TX,
      [/where: \{ id: toDbId\(dto\.id\), version: dto\.version \}/, 'CAS 的 where 必须同时带 id 与 version'],
      [/requireCasRow\(/, '空数组必须走 requireCasRow（区分不存在/版本冲突并带 currentVersion）'],
      AUDIT_TX,
    ],
    methods: {
      update: [[/this\.persistUpdate\(/, 'update 必须走 persistUpdate（事务体）']],
    },
  },
  {
    file: 'server/src/modules/product/item/product-price.service.ts',
    fileRules: [
      WRITE_TX,
      [/FOR NO KEY UPDATE/, '改价必须先锁商品行（FOR NO KEY UPDATE，锁内读-比-写）'],
      AUDIT_TX,
    ],
    methods: {
      updatePrice: [[/this\.assertExpectedPrices\(/, 'updatePrice 必须先校验期望价']],
    },
  },
  {
    // 商品批量：三个入口都要写+审计同事务；批量启停已接档案内核，改分类/批删仍显式
    file: 'server/src/modules/product/item/product-batch.service.ts',
    methods: {
      batchCategory: [WRITE_TX, AUDIT_TX],
      batchStatus: [[/runBatchStatus\(/, '批量启停必须走通用批量启停内核']],
      batchDelete: [WRITE_TX, AUDIT_TX],
    },
  },
  {
    file: 'server/src/modules/sale/order/sale.service.ts',
    methods: {
      create: [WRITE_TX, SALE_AUDIT_TX, [/lockSaleProducts\(/, '开单必须先锁商品行（锁序 products→inventories）']],
      update: [
        WRITE_TX,
        SALE_AUDIT_TX,
        [/lockEditableSaleOrder\(/, '编辑必须先锁单头校验状态/version'],
        [/lockSaleProducts\(/, '编辑必须锁「旧∪新」明细商品行（锁序 products→inventories）'],
        [/version: \{ increment: 1 \}/, '编辑必须推进 version'],
      ],
      cancel: [
        WRITE_TX,
        SALE_AUDIT_TX,
        [/lockEditableSaleOrder\(/, '作废必须先锁单头校验状态'],
        [/lockSaleProducts\(/, '作废必须锁明细商品行（锁序 products→inventories）'],
        [/version: \{ increment: 1 \}/, '作废必须推进 version（否则编辑方 CAS 看不到作废）'],
      ],
      invoiceUpdate: [
        WRITE_TX,
        SALE_AUDIT_TX,
        [/lockEditableSaleOrder\(/, '开票标记必须先锁单头校验状态/version'],
        [/version: \{ increment: 1 \}/, '开票标记必须推进 version'],
      ],
    },
  },
  {
    file: 'server/src/modules/sale/return/sale-return.service.ts',
    methods: {
      create: [WRITE_TX, SALE_RETURN_AUDIT_TX, [/lockSaleProducts\(/, '退货开单必须先锁商品行（锁序 products→inventories）']],
      update: [
        WRITE_TX,
        SALE_RETURN_AUDIT_TX,
        [/lockEditableSaleReturnOrder\(/, '退货编辑必须先锁单头校验状态/version'],
        [/lockSaleProducts\(/, '退货编辑必须锁「旧∪新」明细商品行（锁序 products→inventories）'],
        [/version: \{ increment: 1 \}/, '退货编辑必须推进 version'],
      ],
      cancel: [
        WRITE_TX,
        SALE_RETURN_AUDIT_TX,
        [/lockEditableSaleReturnOrder\(/, '退货作废必须先锁单头校验状态'],
        [/lockSaleProducts\(/, '退货作废必须锁明细商品行（锁序 products→inventories）'],
        [/version: \{ increment: 1 \}/, '退货作废必须推进 version'],
      ],
    },
  },
  {
    file: 'server/src/modules/inventory/stock/inventory-adjust.service.ts',
    methods: {
      create: [WRITE_TX, AUDIT_TX, [/lockProductForEdit\(/, '调整必须先锁商品行（锁序 products→inventories）']],
    },
  },
  {
    file: 'server/src/modules/product/import/product-import-commit.service.ts',
    fileRules: [
      [/runInSavepoint\(/, '导入逐行必须走行级 savepoint（一行坏只坏一行）'],
    ],
    methods: {
      commit: [WRITE_TX, AUDIT_TX],
    },
  },
  {
    file: 'server/src/modules/system/user.service.ts',
    methods: {
      create: [WRITE_TX, AUDIT_TX],
      update: [WRITE_TX, AUDIT_TX],
      resetPassword: [WRITE_TX, AUDIT_TX],
      toggleStatus: [WRITE_TX, AUDIT_TX],
    },
  },
  {
    file: 'server/src/modules/auth/auth.service.ts',
    methods: {
      changePassword: [WRITE_TX, AUDIT_TX],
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
  // 文件级规则：检查落在事务封装（如 withStructureLock）里的公共骨架，方法体里看不到
  for (const [re, why] of entry.fileRules ?? []) {
    if (!re.test(text)) violations.push(`${entry.file}: 缺少 ${why}`);
  }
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
console.log(`[check-crud] clean（${checked} 个写方法的骨架完整）`);