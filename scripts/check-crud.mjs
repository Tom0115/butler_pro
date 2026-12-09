// CRUD 骨架守护（挂 pnpm lint）：把「写命令九段」里最容易被手滑删掉、而单测/探针都发现不了的那几行钉住。
// 判据是一条：删掉 CAS 的 version、把 opLog 挪出事务、绕开 withWriteTx 内核、新增库存写入口不登记 CHANGE_STOCK_CALLERS——本检查必红。
// 它只检查方法体里还有没有这些结构，不判断写法优劣；
// 有意重构（比如换掉事务封装）时改 REGISTRY 是一步显式动作，而不是让门禁静默放行。
//
// 为什么不做成「扫描所有 service」：判定「这是不是一个写方法」的启发式一定会误伤（ensure/options/list 都有写）。
// 采用白名单登记：新增一个照抄模板的域时，把它登记进来，正是我们希望发生的动作。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '..');

const TX = [/\$transaction\(async \(tx\)/, '写操作必须包在 $transaction 里'];
// 业务事务内核 common/db/write-tx.ts 统一 maxWait 2s / timeout 31s（> 连接级 statement_timeout=30s）
// + 并发重试（P2034/并发 P2010 重跑整段事务，耗尽后经 translateDbError 翻译）。
// 写方法统一走 withWriteTx。方法体里看不到这些是对的（封装在核心里），
// 所以这里改判「有没有走内核」，而内核本身由下面的条目单独钉住——否则把封装删了没人发现。
const WRITE_TX = [
  /withWriteTx\(/,
  '写操作必须包在 withWriteTx 里（事务 + guardDb）',
];
const AUDIT_TX = [/\{ tx \}/, '审计必须与写同事务（opLog.log(entry, { tx })）'];
const SALE_LOG_ENTRY = (name) => [new RegExp(`\\b${name}\\(`), `审计 detail 必须走 sale-audit 的 ${name} builder 单源（键集冻结）`];
const ARCHIVE_SNAPSHOT = [
  /snapshot:\s*\w*AuditSnapshot\(/,
  '档案类 create/单删审计必须带基线快照（detail: { snapshot: xAuditSnapshot(row) }，三类两形规范）',
];
const ARCHIVE_CREATE_LOG = [
  /\w+CreateLogEntry\(/,
  'create 审计必须走 plan 层 xCreateLogEntry 单源（基线快照钉在对应 *-plan.ts）',
];
const ARCHIVE_ENSURE_LOG = [
  /\w+EnsureLogEntry\(/,
  'ensure 审计必须走 plan 层 xEnsureLogEntry 单源（基线快照钉在对应 *-plan.ts）',
];
// 分类/结构树域的事务入口是 withStructureLock（咨询锁 + 事务参数都在里面），方法体里看不到 $transaction
const STRUCT = [/withStructureLock\(/, '结构写必须走 withStructureLock（咨询锁串行化 + 统一事务参数）'];

const REGISTRY = [
  {
    file: 'server/src/common/db/write-tx.ts',
    fileRules: [
      [/\$transaction\(/, '业务事务必须仍由本内核发起（裸写 $transaction 会把 5s 硬编码带回各处）'],
      [/timeout: DB_STATEMENT_TIMEOUT_MS \+ TX_TIMEOUT_HEADROOM_MS/, '事务默认超时必须由连接级语句超时（db-session-guards 30s）加余量推导，结构性保证 > statement_timeout（57014 先于 P2028 触发）'],
      [/isConcurrencyConflict\(/, '事务必须带并发重试（P2034/并发 P2010 重跑整段事务后才翻译）'],
      [/translateDbError\(/, '重试耗尽后必须经 translateDbError 单一出口翻译'],
    ],
    methods: {},
  },
  {
    file: 'server/src/common/prisma/translate-db-error.ts',
    fileRules: [
      [/isConcurrencyConflict\(/, '系统级并发冲突兜底必须保留（翻译为可重试的 DATA_CONFLICT）'],
      [/isLockTimeout\(/, '等锁 55P03 →「行锁被占用」识别必须保留'],
      [/PRISMA_CODES\.TX_TIMEOUT/, '事务超时 P2028 →「操作等待超时」识别必须保留'],
      [/PRISMA_CODES\.POOL_TIMEOUT/, '池超时 P2024 → UNAVAILABLE + retryAfterMs 识别必须保留'],
      [/WAIT_TIMEOUT_RESPONSES/, '三种超时必须查表各自映射（不得折平同码同文案，坑 169）'],
      [/return e;/, '未映射错误必须原样直通（不吞不译，漏给全局过滤器）'],
    ],
    methods: {},
  },
  {
    file: 'server/src/common/crud/cas.ts',
    fileRules: [
      [/casExpect\(/, '写前必须比对 version（casExpect：不存在→NOT_FOUND，不符→VERSION_CONFLICT）'],
      [/id: args\.id, version: args\.expectedVersion/, 'CAS 的 where 必须同时带 id 与 version'],
      [/version: \{ increment: 1 \}/, '写入必须自增 version，旧令牌随即失效'],
      [/casWrite\(/, '写落空必须走 casWrite（命中即返行，0 行进真相表）'],
      [/casMiss\(/, '落空分类必须收口唯一真相表 casMiss（已删→NOT_FOUND / 版本漂移→冲突带 currentVersion / 版本未动→DATA_CONFLICT）'],
    ],
    methods: {},
  },
  {
    file: 'server/src/common/crud/row-delete.ts',
    fileRules: [
      WRITE_TX,
      [/casExpect\(/, '单条删除必须先比 version（不存在/冲突分别报码）'],
      [/\{ id, version: spec\.version \}/, '删除 CAS 的 where 必须由内核组装（id 与 version 同带）'],
      [/rowDeleteLogEntry\(/, '审计组装必须走单源 rowDeleteLogEntry（targetDesc/detail.snapshot 不许散写）'],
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
    file: 'server/src/modules/product/dictionaries/brand-plan.ts',
    fileRules: [
      ARCHIVE_SNAPSHOT,
      [/casAuditDetail\(/, 'update 审计差量必须走 casAuditDetail 单源'],
    ],
    methods: {},
  },
  {
    file: 'server/src/modules/product/item/product-audit.ts',
    fileRules: [
      ARCHIVE_SNAPSHOT,
      [/productAuditColumns\(/, '审计列 SQL 必须由 productAuditColumns 单源拼装'],
    ],
    methods: {},
  },
  {
    file: 'server/src/common/search/engine.ts',
    fileRules: [
      [/nextProductSearchPhase\(/, '列表检索相位阶梯必须走 nextProductSearchPhase 单源'],
      [/runSaleSearchLadder[(<]/, '销售/退货列表检索必须走 runSaleSearchLadder 单一驱动（相位真相表单源 common/search/engine）'],
    ],
    methods: {},
  },
  {
    file: 'server/src/modules/sale/sale-audit.ts',
    fileRules: [
      [/saleLogEntry\(/, '销售/退货审计装配必须走 saleLogEntry 单源基座（module/action/targetDesc/detail 键序冻结）'],
    ],
    methods: {},
  },
  {
    file: 'server/src/modules/sale/sale-totals.ts',
    fileRules: [
      [/splitOrderDiscount\(/, '整单优惠钳制（超折前收 0）决策必须收口内核 splitOrderDiscount，服务端不得另写一份'],
      [/summarizeSaleAmounts\(/, '销售/退货金额汇总必须收口 summarizeSaleAmounts 单源（退货退款=Σ行(金额+税额) 复用同一基座，非负闸门拒负值穿透）'],
    ],
    methods: {},
  },
  {
    file: 'server/src/modules/sale/sale-search-core.ts',
    fileRules: [
      [/buildSaleDocKeywordWhere\(/, 'order/return keyword where 必须经参数化单源 buildSaleDocKeywordWhere'],
      [/withSearchMatched[(<]/, '详情行命中标注必须走 withSearchMatched 单源'],
    ],
    methods: {},
  },
  {
    file: 'server/src/modules/sale/sale-stock.ts',
    fileRules: [
      [/moveSaleStock\(/, '销售域库存动线唯一出口（出库/冲销售/退货/冲退货四向）'],
      [/NEGATIVE_BIZ/, '出库/冲退货取负、冲销售/退货保正量的真相表必须保持单源'],
      [/\.sort\(/, '多行动库必须按 productId 升序（坑 123 锁序，防成环死锁）'],
    ],
    methods: {},
  },
  {
    file: 'server/src/modules/sale/sale-lock.ts',
    fileRules: [
      [/lockSaleOrderForWrite\(/, '销售单写锁必须走 lockSaleOrderForWrite 单源'],
      [/lockSaleReturnOrderForWrite\(/, '退货单写锁必须走 lockSaleReturnOrderForWrite 单源'],
      [/lockSaleCustomerIfNeeded\(/, '客户 FOR SHARE 锁校验必须归位 sale-lock.ts'],
      [/lockSaleProducts\(/, '销售域商品纯锁入口（作废路径，锁序 products→inventories 上游）'],
      [/lockAndLoadSaleProducts\(/, '销售域商品锁读合一入口（先单表 FOR NO KEY UPDATE 锁商品再单 SQL 取快照，封死漏锁直读与 PG EPQ 连接丢行）'],
    ],
    methods: {},
  },
  {
    file: 'server/src/modules/sale/sale-guard.ts',
    fileRules: [
      [/saleOrderWriteGuard\(/, '销售单 DB 异常映射必须走分实体单源 saleOrderWriteGuard'],
      [/saleReturnWriteGuard\(/, '退货单 DB 异常映射必须走分实体单源 saleReturnWriteGuard'],
      [/assertSaleDocActive\(/, '单据有效态断言必须走 assertSaleDocActive 单源'],
      [/assertProductsSellable\(/, '商品停售校验必须走零 IO 纯断言 assertProductsSellable'],
    ],
    methods: {},
  },
  {
    file: 'server/src/modules/product/dictionaries/brand.service.ts',
    methods: {
      create: [WRITE_TX, AUDIT_TX, ARCHIVE_CREATE_LOG],
      update: [
        WRITE_TX,
        [/casUpdate\(/, '写命令必须走 casUpdate（内核统一钉住 CAS where、version 递增、空数组回查）'],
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
    file: 'server/src/modules/customer/customer-plan.ts',
    fileRules: [
      ARCHIVE_SNAPSHOT,
      [/casAuditDetail\(/, 'update 审计差量必须走 casAuditDetail 单源'],
    ],
    methods: {},
  },
  {
    file: 'server/src/modules/customer/customer.service.ts',
    methods: {
      create: [WRITE_TX, AUDIT_TX, ARCHIVE_CREATE_LOG],
      update: [
        WRITE_TX,
        [/casUpdate\(/, '写命令必须走 casUpdate（内核统一钉住 CAS where、version 递增、空数组回查）'],
        AUDIT_TX,
      ],
      delete: [
        [/version: dto\.version/, '删除必须把 version 交给通用删除内核'],
        [/runRowDelete[(<]/, '删除必须走通用行级删除内核（事务/审计/CAS 在内核钉住）'],
      ],
      batchStatus: [[/runBatchStatus\(/, '批量启停必须走通用批量启停内核']],
      ensure: [WRITE_TX, AUDIT_TX, ARCHIVE_ENSURE_LOG],
      batchDelete: [
        [/table: 'customers'/, '批量删除必须声明 customers 表'],
        [/runBatchDelete\(/, '批量删除必须走通用批量删除内核'],
      ],
    },
  },
  {
    file: 'server/src/modules/product/dictionaries/unit-plan.ts',
    fileRules: [
      ARCHIVE_SNAPSHOT,
      [/casAuditDetail\(/, 'update 审计差量必须走 casAuditDetail 单源'],
    ],
    methods: {},
  },
  {
    file: 'server/src/modules/product/dictionaries/unit.service.ts',
    // 单位没有 ensure（商品表单里是纯下拉），也没有 remark/searchToken：模板同构但字段面更小
    methods: {
      create: [WRITE_TX, AUDIT_TX, ARCHIVE_CREATE_LOG],
      update: [
        WRITE_TX,
        [/casUpdate\(/, '写命令必须走 casUpdate（内核统一钉住 CAS where、version 递增、空数组回查）'],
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
        // 结构写全在咨询锁内串行化；update/delete 同形态：锁内 casExpect 比对 version，WHERE 再带 id+version 双保险
        [/casExpect\(/, '删除必须比对 version（锁内 casExpect，结构写已串行化）'],
        AUDIT_TX,
      ],
    },
  },
  {
    // 商品 item 拆为用例 service + 共享底层（code/guard/in-use/row/write/diff）：规则按方法体直接绑定
    file: 'server/src/modules/product/item/product-create.service.ts',
    methods: {
      create: [[/this\.createWithCode\(/, 'create 必须走 createWithCode（事务体）']],
      createWithCode: [WRITE_TX, AUDIT_TX, ARCHIVE_CREATE_LOG],
    },
  },
  {
    file: 'server/src/modules/product/item/product-delete.service.ts',
    methods: {
      delete: [
        WRITE_TX,
        [/casExpect\(/, '删除必须比对 version（casExpect 落在锁读行上：锁读 0 行→NOT_FOUND，陈旧→VERSION_CONFLICT）'],
        AUDIT_TX,
        [/productDeleteLogEntry\(/, '单删审计必须走 plan 层 productDeleteLogEntry 单源（基线快照钉在 product-audit.ts）'],
      ],
    },
  },
  {
    file: 'server/src/modules/product/item/product-update.service.ts',
    methods: {
      update: [
        WRITE_TX,
        [/where: \{ id: \w[\w.]*, version: \w[\w.]* \}/, 'CAS 的 where 必须同时带 id 与 version'],
        [/casWrite\(/, '空数组必须走 casWrite（区分不存在/版本冲突并带 currentVersion）'],
      ],
      finishUpdate: [AUDIT_TX],
    },
  },
  {
    file: 'server/src/modules/product/item/product-price.service.ts',
    methods: {
      updatePrice: [
        WRITE_TX,
        [/resolvePriceUpdate\(/, 'updatePrice 决策必须收口纯函数 resolvePriceUpdate（期望价 CAS→变更推导→三结果）'],
        AUDIT_TX,
      ],
      lockPriceRow: [[/FOR NO KEY UPDATE/, '改价必须先锁商品行（FOR NO KEY UPDATE，锁内读-比-写）']],
    },
  },
  {
    file: 'server/src/modules/product/item/product-batch.service.ts',
    methods: {
      batchCategory: [[/runBatchStatus\(/, '批量改分类必须走通用批量置位内核']],
      batchStatus: [[/runBatchStatus\(/, '批量启停必须走通用批量启停内核']],
      batchDelete: [WRITE_TX, AUDIT_TX],
    },
  },
  {
    file: 'server/src/modules/sale/order/sale.service.ts',
    fileRules: [
      [/rewriteSaleOrderContent\(/, '编辑替换必须走 rewriteSaleOrderContent 单件（冲正→删旧→CAS 写头→建行→重出）'],
      [/version: \{ increment: 1 \}/, '单据写必须推进 version'],
    ],
    methods: {
      create: [WRITE_TX, AUDIT_TX, SALE_LOG_ENTRY('saleCreateLogEntry'), [/lockAndLoadSaleProducts\(/, '开单必须先锁商品行再读快照（lockAndLoadSaleProducts，锁序 products→inventories）']],
      update: [
        WRITE_TX,
        AUDIT_TX,
        SALE_LOG_ENTRY('saleUpdateLogEntry'),
        [/lockSaleOrderForWrite\(/, '编辑必须先锁单头校验状态'],
        [/casExpect\(doc, SALE_ORDER_CAS/, '编辑必须显式断言乐观锁版本（casExpect 原语）'],
        [/lockAndLoadSaleProducts\(/, '编辑必须锁「旧∪新」明细商品行并取新明细快照（lockAndLoadSaleProducts，锁序 products→inventories）'],
        [/rewriteSaleOrderContent\(/, '编辑必须走替换件（version 推进与 CAS 写头在其内）'],
      ],
      cancel: [
        WRITE_TX,
        AUDIT_TX,
        SALE_LOG_ENTRY('saleCancelLogEntry'),
        [/lockSaleOrderForWrite\(/, '作废必须先锁单头校验状态'],
        [/lockSaleProducts\(/, '作废必须锁明细商品行（锁序 products→inventories）'],
        [/version: \{ increment: 1 \}/, '作废必须推进 version（否则编辑方 CAS 看不到作废）'],
      ],
    },
  },
  {
    file: 'server/src/modules/sale/return/sale-return.service.ts',
    fileRules: [
      [/rewriteSaleReturnOrderContent\(/, '退货编辑替换必须走 rewriteSaleReturnOrderContent 单件（冲正→删旧→CAS 写头→建行→重出）'],
      [/version: \{ increment: 1 \}/, '单据写必须推进 version'],
    ],
    methods: {
      create: [WRITE_TX, AUDIT_TX, SALE_LOG_ENTRY('saleReturnCreateLogEntry'), [/lockAndLoadSaleProducts\(/, '退货开单必须先锁商品行再读快照（lockAndLoadSaleProducts，锁序 products→inventories）']],
      update: [
        WRITE_TX,
        AUDIT_TX,
        SALE_LOG_ENTRY('saleReturnUpdateLogEntry'),
        [/lockSaleReturnOrderForWrite\(/, '退货编辑必须先锁单头校验状态'],
        [/casExpect\(order, SALE_RETURN_CAS/, '退货编辑必须显式断言乐观锁版本（casExpect 原语）'],
        [/lockAndLoadSaleProducts\(/, '退货编辑必须锁「旧∪新」明细商品行并取新明细快照（lockAndLoadSaleProducts，锁序 products→inventories）'],
        [/rewriteSaleReturnOrderContent\(/, '退货编辑必须走替换件（version 推进与 CAS 写头在其内）'],
      ],
      cancel: [
        WRITE_TX,
        AUDIT_TX,
        SALE_LOG_ENTRY('saleReturnCancelLogEntry'),
        [/lockSaleReturnOrderForWrite\(/, '退货作废必须先锁单头校验状态'],
        [/lockSaleProducts\(/, '退货作废必须锁明细商品行（锁序 products→inventories）'],
        [/version: \{ increment: 1 \}/, '退货作废必须推进 version'],
      ],
    },
  },
  {
    file: 'server/src/modules/inventory/inventory-adjust.service.ts',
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
    file: 'server/src/modules/system/user/user.service.ts',
    methods: {
      create: [WRITE_TX, AUDIT_TX],
      update: [WRITE_TX, AUDIT_TX],
      resetPassword: [WRITE_TX, AUDIT_TX],
      toggleStatus: [WRITE_TX, AUDIT_TX],
    },
  },
  {
    file: 'server/src/modules/auth/auth-password.service.ts',
    methods: {
      changePassword: [WRITE_TX, AUDIT_TX],
    },
  },
];

function methodBody(text, name) {
  const re = /^ {2}(?:(?:private|protected|public|static) )*(?:async )?([A-Za-z_$][\w$]*)\(/gm;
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

const CHANGE_STOCK_CALLERS = {
  'server/src/modules/product/item/product-insert.service.ts':
    '建档期初：同一事务里刚建的商品，库存行必不存在（applyOpeningStock 专用快路径）',
  'server/src/modules/inventory/inventory-adjust.service.ts':
    '函数内先 lockProductForEdit(tx, productId) 再 changeStock',
  'server/src/modules/sale/sale-stock.ts':
    '销售域四动线（sale_out/reverse_sale/sale_return/reverse_return）唯一动库出口；商品行锁在上游：开单/编辑经 lockAndLoadSaleProducts（先单表 FOR NO KEY UPDATE 锁商品再单 SQL 取快照），作废经 lockSaleProducts 锁旧明细（order/return 两 service）',
};

const STOCK_WRITE_RE = /\b(?:changeStock|applyOpeningStock)\(/;

function collectSourceFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === 'generated' || name === 'node_modules') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...collectSourceFiles(path));
    else if (name.endsWith('.ts') && !name.endsWith('.test.ts')) out.push(path);
  }
  return out;
}

const stockCallers = collectSourceFiles(join(ROOT, 'server', 'src'))
  .map((path) => ({ path, rel: relative(ROOT, path).replace(/\\/g, '/') }))
  .filter((f) => f.rel !== 'server/src/modules/inventory/inventory-stock.ts')
  .filter((f) => STOCK_WRITE_RE.test(readFileSync(f.path, 'utf8')))
  .map((f) => f.rel);

for (const caller of stockCallers) {
  if (!(caller in CHANGE_STOCK_CALLERS)) {
    violations.push(
      `${caller}: 新增库存写入口未登记——必须在同一事务内先锁 products 行，并在 CHANGE_STOCK_CALLERS 登记「商品行锁在哪」（换单位资格判定依赖此前提）`,
    );
  }
}
for (const registered of Object.keys(CHANGE_STOCK_CALLERS)) {
  if (!stockCallers.includes(registered)) {
    violations.push(`${registered}: 已登记但不再调用 changeStock/applyOpeningStock（改名/删除后请同步登记）`);
  }
}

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
console.log(`[check-crud] clean（${checked} 个写方法的骨架完整；库存写入口 ${stockCallers.length} 个已登记商品行锁位置）`);