# 商品导入 v2 · 生产级方案与详细设计（方案 A）

> 状态：设计已定稿，待实现。本文为唯一设计存档，实现以本文为准。
> 范围：商品模块 Excel 批量导入。重写而非增量修改旧实现；旧 `POST /product/import` 灰度后下线。

## 0. 已锁定前提

| 项 | 结论 |
|---|---|
| 架构 | 无状态两阶段：前端解析 → **预检(validate)** → **幂等分片提交(commit)**；零新表 |
| 重复商品 | 默认 `error`，可选 `skip`；不做 upsert |
| 主数据 | 严格模式：全不自动建，预检返回缺失清单，用户建完再导入 |
| 模板 | 13 列（含备注，无状态），名称打头 |
| 上限 | 单文件 ≤ 2000 行；提交分片 ≤ 200 行/片 |

## 1. 端点与数据流

```
前端 xlsx 解析（import-parse.ts）
        │  rows[]（带 Excel 真实行号 row）
        ▼
POST /api/product/import/validate   （只读，整文件一次，≤2000 行）
        │  返回：每行 status+issues + 缺失主数据清单 + 汇总
        ▼
   有缺失/错误 → 用户去基础资料补 → 重新 validate（循环，纯读）
        │  缺失=0 且用户确认
        ▼
POST /api/product/import/commit     （分片 ≤500，带 idempotencyKey）
        │  返回：每行 imported/failed/skipped + productId/code
        ▼
   前端本地生成"错误报表 xlsx" + 汇总
```

- 全部 `POST`，响应恒为 `{ code, message, data, details? }`。
- 预检整文件一次（保证**文件内跨行查重**）；提交分片（控事务时长、可独立重试）。
- 校验失败行不在管道层拦截：body 只守信封（`rows` 为对象数组、长度≤上限），行内字段服务端逐行 `safeParse` → 一行坏只坏一行。

## 2. 契约层（`packages/api-contracts/src/product/import/`）

拆文件：`row.ts`、`options.ts`、`validate.ts`、`commit.ts`、`error.ts`、`constants.ts`。

### 2.1 `row.ts` — 行 schema（复用现有工厂）

| wire key | 工厂/类型 | 必填 | 归一/校验 |
|---|---|---|---|
| `row` | `z.number().int().positive().optional()` | 否 | 前端填入 Excel 真实行号 |
| `code` | `importColumn('编码',32).default('')` | 否 | 留空=自动码；非空走 `assertCodeShape` |
| `name` | `requiredTextField('商品名称',100)` | **是** | `toSingleLine` |
| `aliases` | `importColumn('别名',500)` | 否 | 落库前按 `[,，、]` 拆 |
| `categoryPath` | `importColumn('分类',120)` | 否 | 按 `/` 逐级解析 |
| `brandName` | `importColumn('品牌',50)` | 否 | 按 `normalizeForDup` 匹配 |
| `spec` | `importColumn('规格',50)` | 否 | |
| `unitName` | `requiredTextField('单位名称',20)` | **是** | 按 `normalizeForDup` 匹配 |
| `purchasePrice` | `moneySchema.optional()` | 否 | 字符串两位小数 |
| `salePrice` | `moneySchema` | **是** | |
| `initialQty` | `quantitySchema` + `>=0` refine `.optional()` | 否 | 默认 0 |
| `minStock` / `maxStock` | `moneySchema.optional()` | 否 | min≤max 语义层校验 |
| `remark` | `importColumn('备注',500)` | 否 | **新增列** |

> `row` 之外的字段解析与入库共用同一套工厂 → 导入与手工建档口径一致。

### 2.2 `options.ts`

```
ImportOptionsSchema = {
  duplicatePolicy: 'error' | 'skip'   // 默认 'error'
}
```

### 2.3 `validate.ts`

```
ImportValidateRequest = {
  rows: EnvelopeRow[]            // z.array(z.record(...)).min(1).max(2000)
  options?: ImportOptions
}

Issue = {
  severity: 'error' | 'warning'
  column: string                 // '品牌' / '销售价' / '_row'
  code: string                   // 见 §5
  message: string                // 用户可见
}
RowValidation = {
  row: number                    // Excel 行号
  status: 'valid' | 'warning' | 'error'
  preview?: { name, code, categoryPath, brandName, unitName, salePrice }
  issues: Issue[]
}
MissingMasterData = {
  brands: string[]               // 去重后的显示名
  units: string[]
  categories: { path: string; missingAt: number; missingName: string }[]
}
ValidateResult = {
  rows: RowValidation[]          // 按 row 升序，N 行回 N 条
  missing: MissingMasterData
  summary: { total, valid, warning, error,
             missingBrands, missingUnits, missingCategories }
}
```

### 2.4 `commit.ts`

```
ImportCommitRequest = {
  rows: EnvelopeRow[]            // ≤500（单片）
  options: ImportOptions
  idempotencyKey: string         // 前端生成：fileFingerprint + ':' + chunkIndex
}
RowCommitResult = {
  row: number
  status: 'imported' | 'failed' | 'skipped'
  code: string | null
  productId: string | null
  issues: Issue[]
}
CommitResult = {
  results: RowCommitResult[]
  summary: { total, imported, failed, skipped }
}
```

### 2.5 `constants.ts`

```
PRODUCT_IMPORT_ROWS_MAX        = 2000
PRODUCT_IMPORT_COMMIT_CHUNK    = 200
PRODUCT_IMPORT_FILE_MAX_BYTES  = 10 * 1024 * 1024   // 前端提示用
PRODUCT_IMPORT_TEMPLATE_VERSION = 'v2'
// IDEMPOTENCY_SCOPE 追加
PRODUCT_IMPORT_COMMIT = 'product:import:commit'
```

## 3. 预检（validate）伪代码

```
async validate(rawRows, options, operator):
  results = []; parsed = []

  # 3.1 逐行 schema 校验
  for i, r in rawRows:
    excelRow = r.row ?? i + 2
    safe = ProductImportRowSchema.safeParse(r)
    if !safe.success:
       results[i] = { row: excelRow, status:'error', issues: mapZodIssues(safe.error) }
    else:
       parsed[i] = { data: safe.data, excelRow }
       results[i] = { row: excelRow, status:'valid', issues: [] }

  # 3.2 文件内查重（基于已解析的 dup_key）
  groups = groupBy(parsed.valid, r => dupKeyOf(r.name, r.spec, brandNameKey))
  for g in groups where g.length > 1:
    for r in g: addIssue(r, 'error', 'PRODUCT_IMPORT_DUP_IN_FILE',
                         `与文件内第 ${g.others.join(',')} 行重复`)

  # 3.3 批量预取主数据（每类一次查询，不做逐行）
  catTree   = loadCategoryTree()          # parentId -> children(normalizeForDup)
  unitsByKey= loadUnitsByCompareKey()
  brandsByKey = loadBrandsByCompareKey()
  usedCodes = prequeryExistingCodes(parsed.valid.codes)   # lower(code)
  existingDupKeys = prequeryExistingDupKeys(parsed.valid.dupKeys)

  # 3.4 逐行语义 + 引用校验
  missing = { brands:[], units:[], categories:[] }
  for r in parsed.valid:
     - if minStock && maxStock && min > max → 'PRODUCT_IMPORT_MIN_GT_MAX'
     - categoryPath: split('/') 逐级 by parent+normalizeForDup 走树；
        任一缺失 → 'PRODUCT_CATEGORY_NOT_FOUND'(column=分类) + 记 missing.categories
     - unit: unitsByKey[normalizeForDup(unitName)]；
        缺失 → 'PRODUCT_UNIT_NOT_FOUND' + missing.units；
        status=disabled → 'PRODUCT_UNIT_DISABLED'
     - brand(非空): brandsByKey[normalizeForDup(brandName)]；
        缺失 → 'PRODUCT_BRAND_NOT_FOUND' + missing.brands   # 严格模式=错误
     - code(非空): assertCodeShape → 'PRODUCT_CODE_INVALID'
        或 usedCodes 命中 / 文件内重复 → 'PRODUCT_CODE_EXISTS'(column=编码)
     - dupKey ∈ existingDupKeys:
         policy=error → 'PRODUCT_NAME_DUPLICATED' (error)
         policy=skip  → 同码 warning（提交时跳过）
     status = issues 有 error ? 'error' : (有 warning ? 'warning' : 'valid')

  # 3.5 汇总（去重 missing）
  return { rows: results.sort(byRow), missing: dedup(missing),
           summary: count(results) + count(missing) }
```

要点：**全程只读**；不建品牌/分类/单位；`missing` 用 `normalizeForDup` 判命中（避免"我建了却说缺"）；文件内重复一并在此拦掉。

## 4. 提交（commit）伪代码

```
async commit(chunkRows, options, idempotencyKey, operator, ip):
  requestHash = hash(chunkRows + options)

  return withIdempotency(prisma,
    { userId, scope:'product:import:commit', key:idempotencyKey, requestHash },
    async tx => {

      # 4.1 取号（业务事务外口径：在进入本函数前领取亦可；此处示意）
      autoRows = chunkRows.filter(code 为空 & 语义可插入)
      assignedCodes = await reserveAutoCodes(autoRows.length)

      # 4.2 批量预取主数据（新鲜读，配合防御性重校验）
      refs = await loadRefs(tx)   # categoryTree/units/brands（含 status）

      results = []
      for (i, r) in chunkRows:
        SAVEPOINT sp_i
        try:
          resolved = resolveRefs(r, refs)      # 缺则抛行级 BizException
          code = r.code || assignedCodes.next()
          input = buildInsertInput(resolved, code, operator)
          inserted = inserter.insert(tx, input, { generated: !r.code }, operator)
          results.push({ row:r.row, status:'imported', code: inserted.code,
                         productId: String(inserted.id), issues: [] })
          RELEASE SAVEPOINT sp_i
        catch e:
          ROLLBACK TO SAVEPOINT sp_i
          if e is BizException:
             results.push({ row:r.row, status:'failed', code:null, productId:null,
                            issues: [{ severity:'error', column, code:e.code, message:e.message }] })
          else:
             logger.error(...)
             results.push({ row:r.row, status:'failed', ...,
                            issues: [{ column:'_row', code:'PRODUCT_IMPORT_SYSTEM_ERROR',
                                       message:'系统处理失败，请稍后重试（该行未导入）' }] })

      return { response: { results, summary: count(results) } }
    })
```

**关键正确性点**：
1. **分片单事务 + 行级 `SAVEPOINT`**：单行失败只回滚该行，其余照常提交；比逐行事务少 N 次提交。
2. **批量取号**：一次 `UPDATE ... RETURNING` 领一段（水位只增、允许跳号）；失败行的号成为空洞——符合现有口径。
3. **写库单点复用** `ProductInsertService.insert`：唯一性（`code`/`dup_key` 唯一索引）、FK 守卫、`initStock`、`recordPriceHistory` 全走既有实现。
4. **幂等**：同 `idempotencyKey` 重试直接回放本次分片结果。
5. **防御重校验**：validate 与 commit 之间存在时间窗，提交时再查一次，如实失败给明确原因。
6. **锁序**：`products → inventories`，与全仓一致。

## 5. 行级错误码（复用为主，少量新增）

| issue.code | 复用/新增 | 触发 |
|---|---|---|
| `PRODUCT_CODE_INVALID` | 复用 | 手填编码形态非法 |
| `PRODUCT_CODE_EXISTS` | 复用 | 编码已存在/文件内重复 |
| `PRODUCT_NAME_DUPLICATED` | 复用 | dup_key 已在库 |
| `PRODUCT_UNIT_NOT_FOUND` / `PRODUCT_UNIT_DISABLED` | 复用 | 单位缺失/停用 |
| `PRODUCT_BRAND_NOT_FOUND` | 复用 | 品牌缺失（严格模式=错误） |
| `PRODUCT_CATEGORY_NOT_FOUND` | 复用 | 分类路径缺失 |
| `PRODUCT_IMPORT_DUP_IN_FILE` | 新增 | 文件内同名同规格同品牌 |
| `PRODUCT_IMPORT_MIN_GT_MAX` | 新增 | 库存下限>上限 |
| `PRODUCT_IMPORT_FIELD_INVALID` | 新增 | zod 字段校验失败 |
| `PRODUCT_IMPORT_SYSTEM_ERROR` | 新增 | 非业务异常（脱敏文案） |

## 6. 缺失清单结构（前端消费）

```
missing = {
  brands:     ["正泰","德力西"],
  units:      ["台","个"],
  categories: [{ path:"家用电器/厨房电器", missingAt:2, missingName:"厨房电器" }]
}
```
前端在预览页顶部渲染"待补主数据"面板：分组列出、可一键复制；每项旁可放"去新建"入口（显式，非静默自动建）。

## 7. 前端（`client/src/pages/product/import/`）

```
pages/product/import/
├─ ImportWizard.vue              # 容器 + 状态机
├─ steps/
│  ├─ StepUpload.vue             # 下载模板 / 选文件（.xlsx,.xls）
│  ├─ StepPreview.vue            # 预检结果：汇总卡 + 缺失面板 + 错误表
│  ├─ StepCommit.vue             # 分片进度 + 实时行状态 + 取消/重试
│  └─ StepResult.vue             # 成功/失败统计 + 下载错误报表 + 重导
├─ components/
│  ├─ MissingMasterDataPanel.vue # brands/units/categories 分组
│  ├─ RowIssueTable.vue          # ProTable：行号/名称/状态/错误列
│  └─ ImportSummaryCards.vue
├─ composables/
│  └─ use-import-flow.ts         # 编排：parse→validate→(补齐/重检)→commit 循环
├─ import-parse.ts               # 模板生成 + 工作簿解析（表头别名/空行/行号）
├─ import-report.ts              # 由结果本地生成错误报表 xlsx（含公式注入转义）
├─ import-fingerprint.ts         # 文件指纹 + 分片 idempotencyKey
└─ import-types.ts               # 从契约包 re-export
```

**向导状态机**：`idle → parsed → validating → preview_ready | preview_blocked → committing → done | cancelled`
**交互护栏**：导入中禁关弹窗 + `beforeunload`；分片失败指数退避重试；结束时 `invalidateQueries(['product'],['inventory'])`（严格模式下无品牌/分类变更）。
**组件规范**：全部 `defineOptions({ name })` 唯一命名；单文件 ≤250 行；预览/结果用 ProTable。

## 8. 性能预算

| 场景 | 目标 | 手段 |
|---|---|---|
| validate 2000 行 | < 2s | 主数据每类一次 groupBy 预取；纯内存比对 |
| commit 200 行/片 | P95 < 8s | 单事务 + savepoint；批量取号（独立短事务预留号段，主事务不碰计数器）；chunk 可配 |
| body | ≤ 2MB | 2000 行约 < 1MB；超限提示拆文件 |

## 9. 与现有代码的关系（零迁移）

- **不修改**现有业务文件；新增 `server/src/modules/product/import/` 子模块与前端 `pages/product/import/`；仅在 `product.module.ts` 注册新控制器、在列表页挂新入口（最小接线）。
- 复用（只读依赖）：`ProductInsertService.insert`、`product-shared.ts`（`toProductData`/`dupKeyOf`/`withProductCode`...）、`InventoryService`、`withIdempotency`。
- **无数据库迁移**（方案 A 不建表）；仅契约包新增常量/错误码/schema。
- 旧 `POST /product/import` 保留，待新流程灰度验收后下线（P4，新增式切换，可回滚）。

## 10. 测试要点

- 单测：`import-parse`（表头别名/空行/行号/非法金额）、纯规则（dup_key/min≤max/别名拆分/编码形态）。
- 服务测试（stub，仿现有 `product-import.service.test.ts`）：N 行回 N 条有序、一行坏只坏一行、文件内重名、四种主数据缺失、系统异常脱敏、幂等重放。
- 真库探针 `pnpm probe:import` 扩展：并发同名、savepoint 回滚隔离、批量取号跳号、2000 行计时。
- 契约/E2E：整链路 happy path + 断网重试。

## 11. 分期（每期可独立验收 + 提交）

1. **P0** 契约（row/options/validate/commit/error/constants）+ 纯规则函数。
2. **P1** `validate` 端点 + 前端 Step1-2（预检、缺失面板、错误表）。
3. **P2** `commit` 端点（savepoint 执行器 + 批量取号 + 幂等）+ 前端 Step3-4。
4. **P3** 错误报表导出 + 重导 + 审计/日志 + Step5。
5. **P4** 真库探针/性能校准/灰度切换，下线旧端点。
