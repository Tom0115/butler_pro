# 前端重构台账（已结项）

> 本文是**结果台账**，不是规范：记录分块结论、最终快照、剩余待办与协作协议。
> 规范本身在各 `docs/conventions/*.md`；踩坑仍写 `docs/pitfalls.md`。
> **状态**：B1–B7 全部完成并于 2026-10-20 结项，主干 `43f4f65` 已推送、工作区干净。B8 不做，理由见 §6。
> 结项后另做了一批「L1 卫生批」（`43f4f65`）：删死组件、清未用依赖、xlsx 惰性化、dev 路由守卫，见 §6。
> **快照基线**：`main@9379bae`（2026-10-19），扫描范围 `client/src`（188 文件 / 25,463 行）。

## 1. 分块结论（B1–B7 全部完成）

| 块 | 内容 | 结果 | 提交 |
|---|---|---|---|
| B1-pre | 视觉族固件化 | 固件数据集 + 冻结浏览器时钟，视觉族脱离「库里恰好有数据」 | 700bd2c |
| B1 | 护栏扩面 | 主干盲区补 10 条基线（21 → 23 条） | 700bd2c |
| B2 | 违规清理 | 金额内核直引 ×2 收口到 `@/utils/money`、`MAX_MONEY_2` 改取契约包、裸 NInput 搜索 ×2 → `search-input` | 28eb9f7 |
| B3 | 抽象补齐 | `ModalForm` / `DateRangeFilter` / `RowActions` + 各一页样板 | cc4a4e0 |
| B4 | sale 目录收拢 | `pages/sale/` 23 文件 → 8 路由页 + `line/` `pos/` `return/` `panes/` | 1a69d3c |
| B5 | 列表页族收口 | DateRangeFilter 6 页、RowActions 8 页、工具栏主操作左移 3 页 | 24f90de |
| B6 | 单据/开单页拆分 | `DocDetailShell`、`DocItemsPane`、`useReturnCreate`、`usePosCheckout` | bb81a47 |
| B7 | ProTable 拆分 | 2091 → 800 行：皮肤外置 + 四 hook + `cell-view.ts` | 4bdfa5e |

**排序依据**：B1 是唯一让后续各块「有安全网」的投入；B3 一次消除 3 类重复、覆盖 19 个消费页；B7 刻意靠后——它是护栏最厚但结构最复杂的物种，先让消费侧稳定，回归半径最小。

## 2. 最终快照（`client/src`）

- **规模**：213 个 `.vue`/`.ts`，28,452 行（含 L2/P 系列拆分出的 hook 与单测）；92 个 SFC 中 **21 个超 250 有效行**（`structure.md` 拆分触发线）。
- **超大件 top5**：`pro-table/ProTable.vue` 832（原 2091）、`dev/ProTableDemo.vue` 606、`sale/Return.vue` 580、
  `sale/Pos.vue` 571、`product/List.vue` 424。TS 侧最大 `pro-table/use-table-engine.ts` 492。
  `pro-table/ColumnSettingsPanel.vue` 已于 P1–P4 拆到 **378 行**（详见 §6 末尾）。
- **B6 成效**：Pos 1019 → 527、ReturnCreate 692 → 200、Detail 386 → 349、ReturnDetail 267 → 239、底窗 271 → 156。
- **大页拆分成效（2026-10-24）**：`sale/List.vue` 719 → **379**、`product/List.vue` 713 → **424**；两页原来标为
  「消费者自有逻辑、再拆只能拆出一次性 hook」的判断被推翻——拆出的 hook 里 **筛选态 + 列定义 + 行/批量动作**
  都是可测试的独立职责，且同一页内 script 段已无跨职责耦合，详见 §6 末两段。

## 3. 抽象层产出（复用入口）

| 件 | 位置 | 说明 |
|---|---|---|
| `ModalForm` | `components/ui/ModalForm.vue` | 4 个表单弹窗全量迁移；model 存在才渲染 NForm 并确认前 validate |
| `DateRangeFilter` | `components/ui/DateRangeFilter.vue` | 6 页接入；label 可选决定是否套 field-row，默认 260px |
| `RowActions` | `components/ui/RowActions.vue` | 8 页接入；actions 数组 + more 透传 DropdownOption |
| `DocDetailShell` | `components/shells/DocDetailShell.vue` | 销售/退货详情共用；header/items/amount/extra/actions 五槽 |
| `DocItemsPane` | `pages/sale/panes/DocItemsPane.vue` | 明细底窗壳（拖高 + 收起 + 量宽重算）；**必须传 pane-class**，视觉 spec 依赖该选择器 |
| `downloadXlsx` | `utils/export-xlsx.ts` | 销售/退货/收款/对账单/商品五处导出唯一落盘层；**async**，内部惰性 `await import('xlsx')`，调用方须 await |

**刻意不做**：金额表单行（`field-row` + `MoneyInput` 已够薄）、分页 / `remote` 接线（13 页均单行，真重复在查询组装）、POS holds/submit 再抽（无 UI 级 e2e，风险收益不匹配）。

## 4. 护栏盲区（剩余；另 2 条明确排除）

> 2026-10-24 注：上表是**视觉基线**盲区，仍待按需补。这些路由的**功能层**护栏已由
> `pnpm e2e:write-paths`（见 testing.md）补上（purchase/payment/customer/product 的
> create+update 主干 + 唯一性拒 + cancel 冲正）；`/change-password` 仍未覆盖（弱口令
> 强制跳转路径已有四个 auth.setup 兜底，改密功能本身零覆盖，待 auth 域下一块）。

| 模块 | 盲区路由 |
|---|---|
| fund | `/fund/payment/create` |
| purchase | `/purchase/create` |
| customer | `/customer/create`、`/customer/edit/:id` |
| product | `/product/create`、`/product/edit/:id`、`/product/brand`、`/product/unit` |
| sale | `/sale/return-create` |
| 其他 | `/change-password` |

明确排除（**运行期才确定的内容**落在参与量宽的列里 → 像素基线必翻面，见坑 70）：
`/system/log`、`/system/user`。

现有 23 条基线见 `e2e/visual/visual.spec.ts`；残余暴露：无日期窗的 `/customer`、`/product/list` 仍列全量行（`/inventory/records` 已改为按固件前缀筛选，对库新增免疫）。

## 5. 已达标（重构时不要动）

`defineOptions({name})` 80/80 覆盖 0 重名；lucide 直引 0（注册表除外）；组件内 `useMessage()` 0；
`role === 'admin'` 散写 0；`any` 0；`TODO/FIXME` 0；散写 hex / 色板类 / 阴影字面量 0（hex 全在打印白名单）；
绕过 api 层的 axios 直调 0；旧表格物种 0；**lint warning 0**（原 53 条已清零，e23996e）。

## 6. 收尾状态（2026-10-20 结项）

**B8 不做**。前七块每块都有客观闸门（lint / typecheck / e2e / 视觉基线），B8 三项指标
（首屏 JS 与 LCP、POS 逐键延迟、1000 行滚动 FPS）要先建测量设施才谈得上验收，当前收益不确定，故不单独开块。

`pnpm build` exit 0；结项时的包体告警（vendor `client` 480 kB / `Dashboard` 511 kB）已在 P0 开 gzip 与 P2 echarts 惰性后消解，见文末两段。
`xlsx` 419 kB 已于 L1 卫生批惰性化（静态边 3 → 0，只在点导出时拉 chunk），不再首屏计入。

**L1 卫生批（结项后，2026-10-20，`43f4f65`）**，零行为变更：

| 项 | 处置 | 收益 |
|---|---|---|
| 死组件 | 删 `components/domain/ProductSelect.vue`（107 行，2026-10-09 后零引用） | 少一个物种；`structure.md` domain 桶同步 |
| 未用依赖 | 移除 `@vueuse/core`、`html2canvas-pro` | lock 减 44 行 |
| xlsx | `utils/export-xlsx.ts` 内部 `await import('xlsx')`；退役 `sale/` `fund/` 两个同构复制层；`import-xlsx.ts` 同步惰性 | 首屏不再拉 419 kB；导出层三份合一 |
| 生产路由 | `/dev/pro-table` 仅 `import.meta.env.DEV` 注册 | `ProTableDemo` 12.53 kB 移出生产包 |

**L1 判据**：静态边指向 xlsx chunk 3 → **0**、动态引用 0 → **2**；`dist` 2,878,582 → **2,869,916** bytes；e2e pro-table 58 passed；
GUI 实测五处导出（销售单/退货单/收款单/客户对账单/商品列表）文件名、工作表名、表头与末行不变，商品导入模板下载 + 解析 2 行正常。

**L2 导出与状态色收口（2026-10-23）**，五处导出的分页循环与四份状态色映射合一：

| 项 | 内容 | 结果 |
|---|---|---|
| 分页拉全量 | `utils/collect-pages.ts` 的 `collectAllPages()`——纯函数无 Vue 依赖，先拉第 1 页判空/超限（`EXPORT_ROW_LIMIT = 5000`，两种情况都不发续页），未超限按 `ceil(total/pageSize)` 续拉，`first` 透传首屏原文（对账单要期初/期末/客户名） | 原五份内联循环 → 1 份 + 7 例单测 |
| 导出编排 | `composables/use-list-export.ts` 的 `useListExport()`（`exporting` / `tableRef` / `visibleColumns()` 滤掉 actions / `runExport()` 防重复点击）+ `exportRowsToXlsx()` 组 AOA 调 `downloadXlsx` | 五页共用 |
| 状态色 | `utils/status-color.ts`：`SALES/PAYMENT/PURCHASE/STOCKTAKE_STATUS_COLOR` + `statusTag()` 统一出 `{ type, text }` | 4 份手写映射 → 1 份（10 文件改引） |
| 常量归位 | `packages/api-contracts/src/endpoint.ts` 导出 `PAGE_SIZE_MAX = 100` / `PAGE_SIZE_DEFAULT = 20`，schema 复用 | 消掉裸字面量 |

**刻意保留的页面差异**：`fund/Statement.vue` 不走 `visibleColumns()`（按 `Object.keys(HEAD_MAP)` 13 列固定导出）、表尾合计/期初/商品明细行与 sheet 名「收款单」逐字保留；`fund/PaymentList.vue` 导出范围读 `dateRange`（该页即改即查，无 applied 双态）。
**顺带修掉**：`sale/Return.vue` 原有的 `all = [first.list]` + `flat()` 漂移（现统一 `out.rows`）。
**验收**：lint 0 error、typecheck 4/4、`test:client` 19 passed（新增 7 例）、五页导出 GUI 实测文件名/工作表名/表头/末行逐字不变、`pnpm e2e:visual` 23 passed。

**P1–P4 ProTable 列设置面板拆分（2026-10-23）**，786 → 378 行，四刀纯机械对等（无行为变更）：

| 刀 | 内容 | 新文件 |
|---|---|---|
| P1 皮肤外置 | `<style scoped>`（219 行）搬成外链，`<style scoped src>` 与 `ProTable.vue` 同款 | `pro-table/col-settings-panel.css`（218 行） |
| P2 行菜单纯函数 | `isMovable`／`rowMenuOptions`／`moveByStep`——上移可行 = 前一位非墙、下移 = 后一位非墙（与拖拽 `onMove` 同口径），越界返回 `null` 不发空转 emit | `col-settings-menu.ts` 55 + 8 例 test |
| P3 分区纯函数 | `splitZones`／`layoutOf`／`sameLayout`；`layoutOf` **按分区数组位置取 keys、不按 `item.pinned` 重切**（拖拽后到引擎回流前 pinned 仍是旧值，重切会把刚拖进固定区的列归回中心）；`sameLayout` 分隔符用 `\u0000` 防 `join(',')` 碰撞漏判 | `col-settings-zones.ts` 39 + 9 例 test |
| P4 拖拽内核 | 三分区 SortableJS 装配、拖入即拒、松手读 DOM 终态 → 新建 hook（`zones` 仍留组件，hook 只读 Ref + 松手整体回写） | `use-col-settings-drag.ts` 161 + `col-settings-types.ts` 16 |

**不许动的清单**（P 系列全程未变）：props/emits 七事件名与载荷、全部 class 名与 DOM 结构、aria-label/title 文案、SortableJS 九个配置项、`ProTable.vue` 的八个绑定。
**验收**：lint PASS（含 design-tokens 与 deploy 13 项）、typecheck 4/4、`test:client` **37 passed / 10 suites**、`pnpm e2e pro-table` **58 passed**、`pnpm e2e:visual` **23 passed**；GUI 在 `/dev/pro-table` 实测皮肤生效、三分区计数、行菜单六项、上移/固定/同区拖拽/跨区拖拽/搜索过滤/重置全部正确，落盘键 `butler-entry-table-cols:dev-pro-table-display` 与刷新后保持均正常。

**代码侧体检结论（2026-10-23，为 P0–P3 定优先级）**：SFC 拆分与抽象层已无油水（见 §2/§3），
剩余优化都在**部署配置与失败路径**上。实测基线：`client/dist` JS+CSS 原始 **2,654,160 B**、
gzip **867,014 B（32.7%）**；最大 chunk `Dashboard` 511 KB（gzip 174 KB，主体是 echarts，
全仓唯一消费者且是登录后落地页）、vendor `client` 480 KB、惰性 `xlsx` 424 KB。

**P0 生产压缩与安全头（2026-10-23）**，纯部署配置、零代码变更：

| 项 | 处置 | 实测 |
|---|---|---|
| 传输压缩 | `deploy/nginx.conf` 加 `gzip on` / `gzip_vary` / `gzip_min_length 1024` / `gzip_comp_level 6` / `gzip_proxied any` / `gzip_types` | 入口 JS 167 KB→**54.8 KB**、vendor 481 KB→**151.8 KB**、CSS 34.5 KB→**7.6 KB**、Dashboard 511 KB→**172.3 KB**；**反代 `/api` 同样生效**（57.8 KB JSON → 2.4 KB）——server 侧无 compression 中间件，此前大列表裸传 |
| 安全头失效修复 | `/assets/` 与 `= /index.html` 补 `X-XSS-Protection` + CSP | 修复前 `/`、`/login`、`/sale/list`、`/index.html`、`/assets/*` **全部缺 CSP**（`location /` 的 CSP 是死代码，见 deployment.md）；修复后三条路径 × 5 头全 **Y**，404 响应亦带（`always`） |
| 深链缓存 | 无需改——`try_files` 内部重定向会继承 `= /index.html` 的 `no-cache` | 实测 `/sale/list` 已带 `Cache-Control: no-cache, no-store, must-revalidate`（上一轮判断有误，此处更正） |

**验收**：临时 nginx 容器（`nginx-unprivileged:1.27-alpine` + 挂载新 conf 与 `client/dist`）实测上表全部数值；
`pnpm lint` PASS（含 `[check:deploy] 13 项`，其中 `nginx listen 8080 ≡ compose 映射 8080` 未受影响）。
**不做**：brotli（基础镜像无模块，要换镜像）、`text/html` 列入 `gzip_types`（nginx 无条件压 + 会告警）。

**P1 发版后白屏防线（2026-10-23）**，新增失败路径的统一处置层：

| 入口 | 处置 |
|---|---|
| `router.onError` | 懒路由 chunk 加载失败 → `utils/chunk-reload.ts` 的 `isChunkLoadError()` 识别 → 闸门内整页重载一次 |
| `window.vite:preloadError` | 资源预载失败；**必须 `preventDefault()`** 否则 Vite 重抛同一错误（`vite@8.2.2` 的 `handlePreloadError`：`if (!e.defaultPrevented) throw err`） |
| `app.config.errorHandler` / `unhandledrejection` / `window.error` | 组件外与组件内未捕获异常统一进 `utils/global-errors.ts`：结构化日志 + 一句 `GENERIC_ERROR_TEXT`，同文案 3 秒内只弹一次；`window.error` 跳过 `event.error` 为 null 的资源 404 |

`chunk-reload.ts` 要点：`CHUNK_RELOAD_KEY = 'butler-chunk-reload-at'`、`CHUNK_RELOAD_WINDOW_MS = 15_000`、`takeReloadTicket(storage, now, windowMs)`——窗口内返回 false 且**不改写时间戳**；存储抛错/记录损坏/时钟回拨一律放行（宁刷一次不卡死）。解析用 `/^\d+$/` 而非 `Number(raw)`（`Number('') === 0` 会把空串判成「1970 年刷过」，坑 55 同族，首版测试即因此失败）。
`global-errors.ts` 要点：`isAlreadyNotified` 用鸭子判定 `err.handled === true`（不 import `RequestError`，避免 utils 反向依赖 api 层）；`RequestError` 新增 `readonly handled = true` 作为「拦截器已弹过」的标记，全局兜底据此跳过——**唯一弹点的延伸：别在别处再弹**。
**验收**：`test:client` **52 passed / 14 suites**（新增 chunk-reload 7 例 + global-errors 7 例）、typecheck 4/4、lint PASS、`pnpm --filter @butler/client build` 5.23s 成功。GUI 实测（Playwright 阻断懒加载模块）：首次失败整页重载一次且不弹提示 → 窗口内再失败改为提示手动刷新（`load` 计数不再增）→ 闸门过期后再失败恢复重载 → 恢复网络后页面正常渲染；`unhandledrejection` 弹一句人话且不重载；三条同源 rejection 只弹一条。

**P2 Dashboard 的 echarts 挪出首屏（2026-10-23）**，全仓唯一 echarts 消费者改惰性：

| 项 | 处置 |
|---|---|
| 抽离 | 新建 `pages/dashboard/TrendChart.vue`：4 个 echarts import + 模块顶层 `use([...])` + `themePrimary` 取色 + `trendOption` + `<v-chart>` 节点整体搬入，props 只收 `points` |
| 惰性 | `Dashboard.vue` 改 `defineAsyncComponent(() => import('./dashboard/TrendChart.vue'))`，模板 `近 30 天销售趋势` 区 `<trend-chart v-if="d" :points="d.trend30d" />` + `v-else` 同高占位（异步加载期不推动下方「今日最新销售单」） |

**体积实测**（`pnpm --filter @butler/client build`，5.70s）：`Dashboard` chunk **511.30 kB → 3.66 kB**（gzip 174.33 → 1.70）；
新增 `TrendChart` 508.03 kB（gzip 172.87，不在 `index.html` 的 `modulepreload` 列表内，确认惰性）；vendor `client` **480.86 → 375.16 kB**（gzip 112.97）——echarts 相关共享模块随之移出 vendor 桶。
**验收**：`pnpm exec playwright test -c e2e/visual/playwright.config.ts -g "首页 Dashboard"` 3 passed 且基线 **0 diff**（`visual.spec.ts` 的 `waitForSelector('canvas')` + 2200ms 动画等待在异步加载下仍满足）；`pnpm e2e:visual` 全量 23 passed；typecheck 4/4、lint PASS。
**不做**：手写 SVG 替 echarts（基线须重采、且失去 tooltip/自适应），vendor 再拆 chunk（Login 也依赖 naive，总量不变）。

**P3 查询/分页/空态三处一致性收口（2026-10-23）**：

| 项 | 处置 | 结果 |
|---|---|---|
| 查询参数片段 | `utils/list-query.ts`：`pageParams()` / `dateWindowParams()`（空窗口返回 `{}`）/ `optionalText()`（空串与空白折 `undefined`，保留 `'0'`）——**只收三件机械转换，字段映射仍各页自持** | 五页（销售/退货/商品/收款/对账单）共用；硬合并成万能工厂会造出没人敢改的抽象 |
| 分页刻度 | `utils/pagination.ts`：`DEFAULT_PAGE_SIZE = PAGE_SIZE_DEFAULT`、`PAGE_SIZE_OPTIONS`（常用档 ∪ 契约上限，过滤超上限档、去重、升序） | `ProTable.vue` 的 `:page-sizes="[10,20,50,100]"`、`use-table-engine.ts` 的两处裸 `20`、`use-pagination.ts` 默认参数全部归位；契约收紧后选择器不再给出服务端必拒的档位 |
| 空态文案 | `utils/empty-hint.ts` 的 `EMPTY_SEARCH_HINT` | 商品列表 / 实时库存两份合一；`e2e/pro-table.spec.ts` 有一条断言直读这句，改文案须同步护栏 |

类型注意：`PAGE_SIZE_OPTIONS` 声明为 `number[]` 而非 `readonly number[]`——naive 的 `page-sizes` 形参是可变的 `(number | PaginationSizeOption)[]`，只读数组过不了 typecheck（TS4104）。
**验收**：`test:client` 59 passed / 14 suites（新增 list-query 7 例）、typecheck 4/4、lint PASS、`pnpm e2e pro-table` 58 passed、`pnpm e2e:visual` 23 passed、`pnpm e2e:sale-search` 8 passed、`pnpm e2e:pos-tax` 3 passed、`pnpm e2e:return-flow` 9 passed。GUI 实测：分页选择器档位 `10 / 20 / 50 / 100`；商品列表与实时库存输入无命中关键词均出同一句提示且 0 行；收款单列表正常出行。

留作后续、谁动到那块时顺手做（不单独立项）：

| 项 | 内容 | 触发时机 |
|---|---|---|
| 护栏 | `/customer`、`/product/list` 改「按固件前缀筛选后再截图」，对库新增免疫（`/inventory/records` 已如此做） | 这两条基线翻面时 |
| 护栏 | 参与首启 `autoBaseline` 量宽的定宽列，若其内容文案会随数据/契约变化（如 `inventory/Records.vue` 的 `bizTypeName`），文案变宽即挤动弹性列 5px → 该类页优先固宽或收窄含变动文案的列（坑 70 同族） | 该列文案或枚举中文名变更时 |
| 大件 | ~~`ColumnSettingsPanel.vue` 709 行未拆~~ → 已于 P1–P4 拆到 378 行（见下） | 已完成 |
| 大件 | ~~`sale/List.vue` 719 行、`product/List.vue` 713 行~~ → 已拆到 379 / 424 行（见下两段） | 已完成 |

**S 系列：`sale/List.vue` 拆分（2026-10-24）**，719 → **379 行**，纯移动无行为变更：

| 刀 | 新文件 | 收走什么 |
|---|---|---|
| S1 筛选态 | `pages/sale/list/use-sale-list-filters.ts`（162 行） | 草稿层/应用快照双态（`formSnapshot`/`snapshot`/`applied`/`applyFilters`/`clearFilters`/`activeCount`/`draftPending`）、日期窗、开票/打印/客户/业务员筛选、业务员选项查询、`listQueryParams` |
| S2 列与单元格语义 | `pages/sale/list/sale-list-columns.ts`（114 行） | 14 列定义（computed → 常量，无响应式依赖）+ `invoiceViewOf` / `statusViewOf` / `exportCellText` |
| S2 动作 | `pages/sale/list/use-sale-list-actions.ts`（128 行） | 作废（带原因确认）、开票标记、打印（C-Lodop 检测 + 标记已打印）、行操作与「更多」菜单 |

`useSaleListFilters(resetPage: () => void)` **收回调而不是 ref**——分页态归页面（`usePagination` 在页面里），传 `setPage` 本身会报 `TS2345`（`(p: number) => void` 不能赋给 `() => void`），要传 `() => setPage(1)`。

**P 系列：`product/List.vue` 拆分（2026-10-24）**，713 → **424 行**，同法四刀：

| 刀 | 新文件 | 收走什么 |
|---|---|---|
| 筛选态 | `pages/product/list/use-product-list-filters.ts`（117 行） | 草稿/应用双态、分类面板联动（`ALL_CATEGORY`/`UNCATEGORIZED`）、品牌/库存哨兵归一（`ALL_BRAND = -1`、`ALL_STOCK = 'all'`）、品牌被删后自动清回「全部」的 watch、`listQueryParams` |
| 批量动作 | `pages/product/list/use-product-batch-actions.ts`（149 行） | 移至分类 / 启用停用 / 删除三个 mutation + 统一收尾（清多选 + invalidate `['product']`）；**`selectedKeys` 归页面，本层只读不持所有权** |
| 行动作 | `pages/product/list/use-product-row-actions.ts`（81 行） | 删除确认、单行启停（复用批量接口、不清勾选）、「更多」菜单与 `rowActionsOf` |
| 行内改价 | `pages/product/list/use-product-price-edit.ts`（69 行） | `mutateAsync` + `toastUndo` 撤销（首填 `from == null` 不带撤销）、价格历史查询（与详情抽屉同 queryKey 共享缓存）、`priceReference` 文案 |

**验收（两页同批）**：typecheck 4/4、eslint `--max-warnings=0` 通过、`pnpm lint` PASS、`test:client` 59 passed / 14 suites、
`pnpm e2e pro-table` **58 passed**、`pnpm e2e:visual` **23 passed**、`pnpm e2e:sale-search` **8 passed**。
GUI 自检（销售列表）：表头 8 项、草稿输入不触发查询（`draftDidNotQuery`）、查询/清空生效、隐藏作废 0 → 20 行、行点击开明细底窗、行操作 `查看 修改 打印 更多`、「更多」= `标记开票 / 作废`、单号跳详情、合计条正常。
GUI 自检（商品列表）：表头 10 项、草稿输入不触发查询、回车后 4 → 3 行、清空回 4 行、库存档位 `全部 / 有库存 / 零库存`、导出 `商品列表.xlsx` 17,966 B 且导入弹层不误开、导入弹层可正常打开关闭、行操作 `查看 修改 更多`、「更多」= `复制 / 停用 / 删除`、批量 `批量操作（2）` 菜单 `移至分类 / 启用停用 / 删除`、双击售价格进入编辑态（`¥5.00` → input `5.00` + popover `建档价 5.00 · 10-19 admin`）且 Esc 退出恢复、零 console 报错。

**`lockWidth` 列宽硬锁（2026-10-24）**：`ProColumn` 新增 `lockWidth?: boolean`，`ProTable` 的 `applyBaseline` 跳过该列（定义宽即最终宽，用户拖宽仍优先）；
`inventory/Records.vue` 的「类型」列改为 `{ width: 90, lockWidth: true }`。**根因**：该列不锁时参与首启内容量宽，库内出现更宽标签（`冲正` → `冲正·销售`）就从 82 涨到 87，差额被弹性列吸收、整表 5px 位移让基线反复翻面；先试过加 `minWidth: 100`，差异反而从 12,813 px 涨到 22,425 px（抬下限只是放大位移），证伪后改硬锁。属有意变更列宽算法，基线按预期重采；`e2e:visual` 连跑两轮均 23 passed。

**GUI 自检的两个通用坑（写进自动化脚本前必看）**：①`search-bar-filters` 折叠区内的按钮（查询/清空）必须先点「筛选」展开，否则定位超时；②列表页行首 `td` 是序号列（`pt-lead pt-idx`），**数据列 td 比表头 th 多 2 个**（选择列 + 序号列），按 `thead th` 索引取 `td` 会整体错位——商品列表双击「售价」时错位到「单位」格，误判为"双击没进入编辑态而是开了抽屉"。

## 7. 协作协议（人机分工）

- **一次一块**：给「块号 + 范围 + 样板文件 + 验收命令 + 边界（什么不许动）」，不要一次给整表。
- **先计划后动手**：大块先要「改哪几个文件、怎么验」的书面计划，认可后再编码。
- **样板先行**：批量任务第一轮只做 1 个样板，review 通过后复制。
- **护栏先绿**：每块开工前先跑一遍 lint / typecheck / e2e 取基线；基线本就不绿先报，不硬改。
- **收尾**：按 AGENTS.md 工作流第 3、4 步——跑绿 → GUI 自检 → commit → 回写本文与对应 conventions。
