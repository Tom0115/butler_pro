# 执行方案：schema 命名收尾词封闭化（19 个改名 + 词表落档）

> 交给执行 AI 的作业书，单个 commit，纯改名零行为变化。2026-11-22 用户拍板。
> 规则：**收尾词定方向**——动作族（动词 / Query / Input / Request / Id / Ids）= 请求；名词族（Dto / ListRow / Option / Result，封闭 4 个）= 响应；都不沾 = 违规。位置（endpoint `body:`/`response:`）仍是真值，命名是索引。
> 已核实：全仓 125 个导出 schema，19 个违规；新名零碰撞；`ProductPriceHistoryRowDto`/`ProductImportRowDto` 两个类型已带 Dto（只改 schema 名）；e2e 已并入根 typecheck 链，改名漂移直接红。

## 0. 硬约束

1. **写代码不写注释**（用户铁律）；本方案是纯改名，不改任何字段、结构、逻辑。
2. 类型与 schema 同名去 `Schema`（`XxxDtoSchema` → `XxxDto`），19 项的类型同步改。
3. typecheck 全程兜底，报错即改，禁止 `as any`、禁止留旧名别名再导出。
4. `docs/plans/` 下历史作业书里的旧名**不改**（历史文档）；`docs/conventions/` 与 REVIEW.md 按第 3 节回写。
5. 一个 commit，提交前跑绿第 4 节命令。

## 1. 命名词表（canonical，抄进 backend.md C 节）

| 家族 | 收尾词 | 含义 | 例 |
|---|---|---|---|
| 请求 | 动词（开集，与端点动作同名） | 写命令体 | `SalesCreateSchema`、`BrandSaveSchema` |
| 请求 | `Query` | 读请求体 | `BrandListQuerySchema` |
| 请求 | `Input` | 可复用输入子件（行项目/选项件） | `SaleItemInputSchema` |
| 请求 | `Request` | 协议级请求 | `LoginRequestSchema` |
| 请求 | `Id` / `Ids` | 按 id（±version）定位的命令体 | `BrandIdSchema` |
| 响应 | `Dto` | 实体/详情/嵌套子件 | `BrandDtoSchema`、`SaleItemDtoSchema` |
| 响应 | `ListRow` | 列表行（可与 Dto 同形别名） | `BrandListRowSchema` |
| 响应 | `Option` | 下拉/联想选项 | `BrandOptionSchema` |
| 响应 | `Result` | 命令/批量/导入结果 | `LoginResultSchema` |

配套三条：① 响应家族封闭 4 token，新增须登记 backend.md；② 字段校验器单独一层（小驼屏如 `newPasswordSchema`、`moneyInputSchema()`，及导出的枚举 schema 如 `ImportRowStatusSchema`），字段级无方向不进表；③ 豁免登记：`JwtPayloadSchema`（token 内嵌 payload，非 wire）。类型层 `Dto` 后缀不背方向语义（`BrandSaveDto` 是请求类型），方向只看收尾词。

## 2. 改名清单（19 项）

### 2.1 响应侧补 Dto（15 项）

| 文件（api-contracts/src/） | schema 旧 → 新 | type 旧 → 新 |
|---|---|---|
| `auth.ts` | `UserInfoSchema` → `UserInfoDtoSchema`（不可叫 UserDto，与 system 用户管理实体撞名） | `UserInfo` → `UserInfoDto`（外部 4 文件：client store/api、e2e pro-table mock 等） |
| `master-data/category.ts` | `CategoryNodeSchema` → `CategoryNodeDtoSchema` | `CategoryNode` → `CategoryNodeDto`（外部 7 文件，最大头） |
| `health.ts` | `HealthSchema` → `HealthDtoSchema` | `Health` → `HealthDto` |
| `product/product.ts` | `ProductSuggestItemSchema` → `ProductSuggestItemDtoSchema` | `ProductSuggestItem` → `ProductSuggestItemDto` |
| `product/product.ts` | `ProductPriceRefSchema` → `ProductPriceRefDtoSchema` | `ProductPriceRef` → `ProductPriceRefDto` |
| `product/product.ts` | `ProductPriceHistoryRowSchema` → `ProductPriceHistoryRowDtoSchema` | 类型已是 `ProductPriceHistoryRowDto`，**不动** |
| `product/import/row.ts` | `ProductImportRowSchema` → `ProductImportRowDtoSchema` | 类型已是 `ProductImportRowDto`，**不动** |
| `product/import/error.ts` | `ImportIssueSchema` → `ImportIssueDtoSchema` | `ImportIssue` → `ImportIssueDto` |
| `product/import/error.ts` | `ImportIssueListSchema` → `ImportIssueListDtoSchema` | 无独立 type，仅 schema |
| `product/import/validate.ts` | `ImportRowPreviewSchema` → `ImportRowPreviewDtoSchema` | `ImportRowPreview` → `ImportRowPreviewDto` |
| `product/import/validate.ts` | `ImportRowValidationSchema` → `ImportRowValidationDtoSchema` | `ImportRowValidation` → `ImportRowValidationDto` |
| `product/import/validate.ts` | `ImportMissingCategorySchema` → `ImportMissingCategoryDtoSchema` | `ImportMissingCategory` → `ImportMissingCategoryDto` |
| `product/import/validate.ts` | `ImportMissingMasterDataSchema` → `ImportMissingMasterDataDtoSchema` | `ImportMissingMasterData` → `ImportMissingMasterDataDto` |
| `product/import/validate.ts` | `ImportValidateSummarySchema` → `ImportValidateSummaryDtoSchema` | `ImportValidateSummary` → `ImportValidateSummaryDto` |
| `product/import/commit.ts` | `ImportCommitSummarySchema` → `ImportCommitSummaryDtoSchema` | `ImportCommitSummary` → `ImportCommitSummaryDto` |

### 2.2 请求侧补动作族 token（4 项）

| 文件 | schema 旧 → 新 | type 旧 → 新 |
|---|---|---|
| `auth.ts` | `LoginSchema` → `LoginRequestSchema` | `LoginDto` → `LoginRequest`（client Login.vue、server auth 侧共约 5 处） |
| `master-data/brand.ts` | `BrandDetailSchema` → `BrandDetailQuerySchema` | `BrandDetailDto` → `BrandDetailQuery`（server 2 文件） |
| `master-data/unit.ts` | `UnitDetailSchema` → `UnitDetailQuerySchema` | `UnitDetailDto` → `UnitDetailQuery`（server 2 文件） |
| `product/import/options.ts` | `ImportOptionsSchema` → `ImportOptionsInputSchema` | `ImportOptions` → `ImportOptionsInput`（外部零消费） |

契约包内部的交叉引用（如 `LoginResultSchema` 引 `UserInfoDtoSchema`、`ImportValidateResultSchema` 引各行/汇总件、`ProductSuggestResultSchema`/`ProductPriceRefsResultSchema` 引各自 item）一并同步；消费方（server 6+ 文件、client 若干、e2e pro-table mock）由 typecheck 逐个报出。

## 3. 文档回写（同 commit）

1. `docs/conventions/backend.md` C 节（API 契约与端到端类型安全）：新增 bullet「**schema 命名收尾词表**」，内容=第 1 节表 + 配套三条（一段写完，≤500 字符可拆两段）。
2. `REVIEW.md` 第 1.H 节（契约断层）末尾补一行：新增/改名 `*Schema` 时核对收尾词在词表内（动作族=请求、名词族封闭 4 token），不在表内 = 意见。

## 4. 验证后提交

```
pnpm --filter @butler/api-contracts build
pnpm gate            # 4 包 typecheck + lint + e2e 契约链
pnpm test:packages   # 契约测试（引用旧名的测试文件同步改）
```

commit message 例：`refactor(contracts): schema 命名收尾词封闭化——19 个违规名归位（响应补 Dto 15、请求补 Request/Query/Input 4），词表落 backend.md`

## 5. 验收

1. 残留清零 grep（src 与消费方应为空；`docs/plans/`、`docs/archive/` 例外）：
   `UserInfoSchema|LoginSchema|CategoryNodeSchema|HealthSchema|ProductSuggestItemSchema|SaleLastPriceItemSchema|ProductPriceRefSchema|ImportOptionsSchema|BrandDetailSchema|UnitDetailSchema|ImportIssueSchema|ImportIssueListSchema|ImportRowPreviewSchema|ImportRowValidationSchema|ImportMissingCategorySchema|ImportMissingMasterDataSchema|ImportCommitSummarySchema|ImportValidateSummarySchema|ProductImportRowSchema|ProductPriceHistoryRowSchema`
2. 类型旧名同口径清零：`UserInfo\b|LoginDto|CategoryNode\b|...`（与上表 type 列一一对应；注意 `UserInfo` 词边界防误伤 `UserInfoDto`）。
3. `pnpm gate` + `pnpm test:packages` 全绿，贴关键输出。
4. `git show --stat`：约 15-25 文件，全部为改名性 diff（无逻辑行变化）。

## 6. 风险

零行为变化，typecheck 与契约测试双兜底。最易错点：①`CategoryNode`→`CategoryNodeDto` 消费面最大（7 文件），漏改即红，属预期；②词边界 grep（`UserInfo` 会命中 `UserInfoDto`）——验收第 2 条用 `\b` 加末尾边界；③`docs/plans/` 历史作业书里的旧名是史料，**不改**。回滚 = `git revert` 单 commit。
