# butler-pro AI 协作开发手册

> 本文件由 ZCode **每次会话自动加载**，只放"没看就出错"的知识：文档维护规则、工作流、铁律、命令、用户约束、坑索引、文档地图。
> 专题约定在 `docs/conventions/*.md`、踩坑全文在 `docs/pitfalls.md`、组件文档就近在组件目录——按文档地图按需加载。
> 产品需求（功能、页面、表结构、业务规则公式、里程碑）见 `docs/REQUIREMENTS.md`。

## 文档维护规则（防膨胀）

1. **新知识先分层**：组件级设计决策 → 组件目录 README（canonical）；全局且"不先知会出错" → 本文件；全局但按需 → `docs/conventions/`；踩坑 → `docs/pitfalls.md` 对应组顶部 + 本文件坑索引补一行（索引只收现行有效条目；消费面已退役的留在 pitfalls 并标「已退役」）。判断标准就一条：这条知识是否需要在看任何代码之前就存在于脑子里。
2. **修订即重写**：更新规则必须删掉被取代的旧文，禁止"（日期 改为…）"式内联修订链；历史进 commit message。
3. **行数预算**：本文件 ≤150 行，超出即审视哪条该毕业去 conventions（与 service 300 行软上限同构）。
4. **单段长度**：任何一段 ≤500 字符——保证可 diff、可引用、编辑工具可直接操作。

## 工作流（每个工作单元固定执行）

```
1. 开工：读本文件（自动加载）→ 按文档地图加载本任务相关章节
2. 编码：严格遵守铁律与各 conventions 文件
3. 完成：pnpm lint && pnpm typecheck 全绿 → 按清单 GUI 自检 → git commit（提交前手动跑绿，无钩子兜底）
4. 沉淀：踩到新坑 → 回写 docs/pitfalls.md 对应组顶部 + 本文件坑索引补一行；新决策 → 回写对应层文档；两者都不许只留在对话里
```

## 铁律速查（违反 = bug；详细依据见 docs/conventions/api.md、backend.md 与 REQUIREMENTS.md 第 6 节）

1. **API 全 POST**：`POST /api/<模块>/<动作>`；GET 例外仅 `/api/health` 与 `/api/metrics`（协议端点），不设其他例外
2. **响应协议四字段**：`{ code, message, data, details? }`；401/403/500 保留真实状态码
3. **错误码用 `ERR.*` 常量**（嵌套组织、叶子值扁平），禁止散写字符串
4. **跨端常量唯一来源 = api-contracts**（constants.ts 等），前后端禁止散写字面量；金额域常量/口径的物理源在 @butler/money-core（契约包再导出）
5. **契约包内部禁止循环导入**：公共件下沉独立文件，一律从具体文件导入，不从 index 导入
6. **schema 只在 api-contracts**：前后端 import，禁止复制粘贴
7. **库存唯一入口**：改动库存必须走 inventory 服务（事务 + 行锁 + 流水），禁止直写 inventories 表
8. **只增不改表**：inventory_records / operation_logs 仅 INSERT/SELECT
9. **计算收口**：库存/金额合计由服务层计算，前端不传不存计算结果
10. **作废全员可用、必须留痕**：作废即反向冲正，operation_logs 记 who/before/after；未作废单据随时可编辑（系统自动冲正修正）
11. **时间序列化**：后端输出格式化字符串（`YYYY-MM-DD HH:mm:ss`），前端纯展示不转换
12. **无权限码**：登录即用全部功能（角色只是岗位标签，`roles.permissions` 恒空）；不可逆动作靠 operation_logs 留痕；账号侧三条兜底——不能停用自己、不能停用最后一个启用账号、重置密码强制下次改密
13. **竞态防线（B7）**：check-then-act 不是正确性保证——Prisma 写操作包 guardDb() 兜 P2002/P2025，唯一性交给 DB 唯一索引，业务路径禁用 findUniqueOrThrow

## 命令速查

```bash
pnpm dev / lint / gate   # 四包并行：dev 起全栈；lint 提交前必跑；gate 全量门禁（含真库探针，需 dev PG；原名 ci 被 pnpm 11 内置命令遮蔽，坑 105）
```

**完整命令表（e2e 护栏族 / 四个真库探针 / tokens:build / db:up / prisma 迁移与 seed）见 `docs/conventions/structure.md` 的「命令速查」段（canonical）；改表先读 `docs/conventions/migrations.md`（canonical）：`--create-only` → 改名到 `<日期><序号>` 之后 → 删 3 条 trgm 误报 `DROP INDEX` → deploy。**

## 已知坑索引（每条一行：编号 症状 → 处置；全文见 `docs/pitfalls.md`，编号沿用、组内新→旧。只收录现行有效条目，消费面已退役的留在 pitfalls 并标「已退役」）

**环境与工具链**
- 105 pnpm 11 内置 `ci` 命令（clean-install）静默遮蔽根 package.json 同名脚本——`pnpm ci` 只重装依赖就退出 0，全量门禁根本没跑（假绿）→ 脚本已改名 `pnpm gate`；自定义脚本名避开包管理器内置命令名，门禁"成功"要核对本该出现的测试/探针日志
- 103 主 e2e config 的 testIgnore 是手工死清单——新增带独立 config 的族（brand-rules/write-paths 曾漏）被"无登录态裸跑"成 401 data null 假失败 → 新增一族必同步登记 testIgnore
- 102 契约字段改名漏改 e2e 手拼 body（expectedUpdatedAt → expectedVersion）→ 接口返回 VALIDATION_FAILED 而 UI 同操作正常，先怀疑调用方字段名；改契约时 grep 必须覆盖 e2e/
- 101 `vite:preloadError` 不 `preventDefault()` 会把同一错误重抛一遍（vite 8 的 `if (!e.defaultPrevented) throw err`）→ 监听里先 preventDefault 再用 `e.payload` 自行处置，否则两套处置并行、控制台两条红字
- 100 e2e auth setup 的 storageState 把「修改密码」页签一起落盘（全部视觉基线多一签、整体右移 500-680px）→ 落盘前 localStorage.removeItem('butler-tabbar')；storageState 是整份 localStorage 快照
- 99 弱口令强制改密打穿四个 auth.setup（admin/123456 命中 WEAK_PASSWORDS → 跳 /change-password，等 '/' 必超时）→ 判据改「离开登录页」再显式 goto('/')；UPDATE must_change_password 无效
- 72 时区正确性不依赖进程 TZ（渲染/单号/日界曾走进程本地 getter，生产容器 UTC 即全员慢 8h）→ date.ts 固定 +08 渲染 + beijingDayStart 日界折算；存储侧已 timestamptz 类型级根治（见 73）
- 71 自包含 e2e 的占位登录态被 App 启动 me() 的 401 打穿（58 例全跳 /login）→ authBoot 内 mock /api/auth/me，再 goto
- 69 视觉护栏跨跑 37-44px「弧边/线交」噪声=Chromium 局部光栅（单通道差 1、逐字节恒不等，肉眼不可见）→ launchOptions 加 --disable-partial-raster（--num-raster-threads=1 无效）
- 67 Tailwind v4 扫描器把注释里的「类名形态字面量」也编译成真工具类（产物凭空多规则、模板里搜不到）→ 注释里并列类名用「与」分隔；等价重构验收要 A/B 产物字节比对
- 61 prisma migrate diff 把 schema 外手工建的索引当漂移要 DROP（trgm GIN 来自 raw SQL 迁移，deploy 即废全文检索）→ 迁移先 --create-only 人工审查 SQL 再 deploy
- 61b squash 历史迁移的 baseline 只能用 `pg_dump --schema-only`——`migrate diff` 静默丢 14 个 CHECK、10 个手写索引（大小写唯一/trgm GIN/盘点 draft 互斥）与 pg_trgm 扩展，丢了照样 deploy 成功 → 验收判据是全对象快照 diff 为空（表/列/索引 indexdef/约束全文/ACL），不是"能跑通"
- 61c 迁移"按域分类"不能靠嵌套目录（子目录会被当成一个迁移）也不能在一个迁移里挂多个 .sql（只跑 `migration.sql`）→ 只能平铺 `<日期><6位序号>_<域名>`，字典序即执行序；14 个 enum 必须独立成迁移前置（跨域 `SettlementType` 否则 42704）；迁移不包事务，半途失败留半成品库；拆分验收 = 语句级等价（排序后逐字节）+ 空库 deploy + 对象快照 diff 为空
- 61d `migrate dev` 生成的目录名用「运行当天日期」，排到 `20261028` 前缀的 11 个初始迁移之前 → **已有库 deploy 假绿、全新空库才炸 42704**，每次生成后先改名 `202610280000<序号>_<域名>` 再部署；改已应用的迁移内容/目录名静默不生效，新表不写 `SET ROLE butler_migrate` 则 ACL 空、应用读不到 → 全部模板与红线见 `docs/conventions/migrations.md`
- 58/52 vite 长跑实例删源文件后解析缓存咬旧路径 → 404 白屏（白屏无 JS 报错先查网络层，重启 client dev 即愈）；视觉模型核验有附和性假阳性（增量漏更致半旧半新）→ 可量化断言一律 evaluate 实测，视觉模型只判观感
- ㊽/㊷/㉒ 改文件与自动化四坑：pwsh 改文件静默毁伤（引号边界 no-op、嵌套数组被拍平成单字符替换）与中文乱码（仅显示层无损）→ 改文件用编辑工具；批量脚本走临时 .ps1 按「old=>new」解析；中文存疑先 od 字节验证。自动化注入点不动交互组件（locator click/fill/press 超时或空转、不驱动 v-model）→ 走 evaluate 合成事件链 / setupState 直调
- ㊺111① 「改了没生效」四型：prisma generate 后 watch 漏编 generated → dist 新旧混杂写 SYSTEM_ERROR（全量 nest build + 真内容变更重启）；重建依赖包后 tsc 仍报"无导出成员" → 删下游 `dist/.tsbuildinfo`；Vite watch 损坏 → 先重启再说，轻症 mtime touch；跨文件改签名被重启窗口截断成「新服务 + 旧控制器」混装体（tsc 绿、dist 文件也新，只有进程内是旧的）→ 杀进程重起 dev，诊断直接查 `error_aggregates` 表。nest watch 另会吐幽灵 TS2305 且重启路径 taskkill 扑空即自杀（vite 孤儿占 5700）→ 重启即愈
- 115 pnpm 10/11 的 overrides 只读 pnpm-workspace.yaml（package.json 的 `pnpm` 字段是死配置、静默无效）→ 钉版/替换一律写 workspace yaml 顶层 `overrides:`，生效以 lockfile 出现 `overrides:` 键为准（zod 4.5.4 已钉：三包版本漂移裂成双实例会让 z.config 词条静默失效）
- 117 契约单测全绿 ≠ 契约接上了线：删掉 `@Body()` 的 `ZodValidationPipe` 照样编译过测，脏数据到服务层才炸 500 → `pnpm probe:validation` 走 HTTP 逐端点投毒，断言 200+VALIDATION_FAILED+中文+details 字段定位，已入 `gate`；验收=删任意管道必红。探针起 Nest 必须 `nest build` 后 import `dist/`（tsx 不写 emitDecoratorMetadata）；判词条先剥 `字段: ` 前缀（`expectedVersion` 含 expected）
- ⑫⑨⑥⑤④② 工具链与环境轻症六条：pnpm 供应链校验卡死 → 切 npmmirror / node 删除保护拦 dev server → 清 NODE_OPTIONS / Windows 保留端口 EACCES → server 已迁 3300（VITE_API_TARGET）/ git CRLF 警告无害 / pnpm 安装脚本被拦 → allowBuilds / prisma generate 后编辑器类型仍旧

**前端（Vue / naive / ProTable）**
- 168 商品列表/表单七处状态过期：选择不随筛选剪枝、批量超 200 不预检、保存后不清 dirty、写后漏失效 brand/category/inventory、末页删空不 clamp、loadFor 无序号（乱序回填）、`Number('')===0` 吞掉 0.00 → 选择态随筛选清空 + `clampTo(total)`、`PRODUCT_BATCH_IDS_MAX` 置灰与守卫、两分支 markClean、按"谁读了这份数据"列全失效面、seq 丢弃旧响应、空值与"未设置"分开判
- 164 乐观锁冲突只弹「请刷新后重试」、前端又不换令牌 → 用户再点保存永远撞同一个冲突，唯一出路是整页刷新（丢掉刚填的表单）→ 冲突纳入 `presentSubmitFailure` 并给两条真会换状态的路（保留我的修改=只重取 `version` 回填、内容不动；重新加载=`loadFor()`），取不到就明说「仍未保存」，绝不静默；同时守三条契约：CAS 失败不涨版本、被拦下的写不落行、令牌只在成功时前进
- 162 DevTools 勾 Offline 不会让请求失败——Chromium 把请求排队、联网后自动重发，界面只是转圈（axios 仍 pending，超时都没到）→ 要造「真失败」用 Block request URL / 停掉 server，Playwright `setOffline` 同理；把「一直转圈」当失败会误判修复没生效
- 160 失败提示的「要不要 toast」必须在请求发出前声明——toast 在拦截器里、响应到达同一 tick 就弹，业务 `catch` 之后才跑，事后撤不回来 → 要用弹窗的失败走请求期参数 `presentFailure(err)=>boolean`（`api/failure.ts` + `defineApi` opts；private 字段靠 `declare module 'axios'` 扩类型），返回 `false` 或自己抛错一律回落 toast（漏写分支只许多弹、不许静默失败），`client.ts` 只保留 `notifyFailure` 一个出口
- 158 提交意图（幂等键）存在组件实例里，而「同签换单」只 `loadFor()` 重灌数据不重建组件 → 上一单失败的键被这一单的内容拿去提交，守卫判 content-changed、用户以为刚保存的那条成功了；sessionStorage 的键还活过刷新 → 凡 keep-alive / 共享 `tabKey` / 同路由换参数都算换单，换单必 `resetSubmitIntent()`（内存变量与 storage 同生命周期），验收=注释掉那行 e2e 必红
- 137/138 分类树链路两条：虚拟哨兵（全部 0 / 未分类 -1）被当成"失效 id"→ 筛未分类时一改分类就被打回全部；平铺树在前端按 parentId 递归组树无深度上限 → 成环脏数据栈溢出白屏 → 按 id 存在性回退前先跳过哨兵；递归按 `CATEGORY_MAX_LEVEL` 截断 + 服务端结构写用 `pg_advisory_xact_lock` 串行化（防环是 check-then-act，不能只靠 FK）；拖拽排序的上限要与"整组齐全性"一起设计（100 上限 × 整组校验 = 同级 >100 的组永远排不了序，现 1000 + 单条 `UPDATE ... FROM (VALUES)`）；**位置不进 version 令牌**——编辑契约 omit sortOrder、整组排序只写 sortOrder 不涨 version，两处必须成对改（只改一处 = 要么排序仍误报冲突、要么旧弹窗把整组顺序写回）；"服务端替调用方算的值"只许一份实现（新建与换父共用 `nextSiblingSortOrder`，含序号上界归一——两处各写 max+1 就会漏一处、写出契约外序号）；删除令牌 `version` 必填（可选 = 静默关掉乐观锁）
- 139 naive NTree 的空 pattern 传成 `undefined` → watcher 用 `.length` 判空失败，关搜索只复位数据不复位展开态（树停在过滤结果）→ 出过滤态用 `:key` 重建实例，别只传空串
- 140 e2e 的 afterAll 清理只 `apiRetry` 不看返回码 → 删除顺序错了（父先于子被 HAS_CHILDREN 拒）也没人知道，每跑一轮往库里堆一棵树而 suite 全绿；选上级下拉的虚拟列表同轮假失败 → 清理统一走 `deleteCategoriesDeepestFirst`（深度倒序 + 每条断言 OK）、选上级走 `pickParentOption`（原位/滚顶/滚底），**验收口径是跑完库里回到基线行数**
- 136 NButton 在 mousedown 里主动 focus 自己 → 下拉 action 区的「+ 新增」点一下就被 NSelect 当成失焦关菜单（`mousedown.prevent` 拦不住，`el.click()` 还能假阳性通过）→ 按钮加 `:focusable="false"`，验证必须真鼠标
- 135 keep-alive 页签 + `refetchOnWindowFocus:false` 下，档案改名/合并不会刷新商品/库存列表里的联表列 → 写操作失效前缀要按"谁读了这份数据"列全（本域 + ['product'] + ['inventory']），不是只失效自己那张表
- 133 GUI 冒烟脚本按「确定」点 naive 确认类按钮恒超时 → Popconfirm 正面默认是**确认**、批量删除对话框才是「删除」→ 先 dump DOM 再写 `getByRole` + `exact`
- 131 ProTable 受控 `selectedKeys` 不随数据/筛选/分页剪枝 → 批量操作带上不可见行、跨页超契约上限 → 页面 watch 筛选/分页显式清空选择（品牌页已做）
- 70 ProTable 首启列宽基线按内容量宽 → 逐轮变化的列内容（服务端时间戳字形宽差，或库里新增更宽的流水/商品名）带动其后弹性列位移 → 该类页不立像素基线（根治：固定宽优先 / 复用登录态 / 视觉护栏 URL 深链带筛选词直达——fill 补筛选无效，量宽已按全量首页量过）
- 68 ProTable 首启列宽基线 canvas 量宽却不校验字体可用 → webfont 未就绪静默回退后备字体（宽差 8px、整表重影）→ 量宽前 fonts.load + 等 fonts.ready
- 66 naive 浮层（NPopover 等）trigger 插槽恒须恰好一个子节点 → v-if 无 v-else 留空槽致 vueuc follower 抛错崩整页 → 两态 v-if/v-else 同置槽内或包恒在单一 span
- 65 naive NCheckbox 无原生 input → 断言读 input.checked 得假阴性 → 读 aria-checked、点根 div（evaluate），断言前先 outerHTML 证实结构
- 63/⑲ @tanstack/vue-query v5 useQuery 返回普通对象+自定义 ref → 模板嵌套取 query.data 拿到 ref 壳、表格静默空表 → 一律解构取顶层 ref
- 62 tabKey 归一路由页面内 router.replace 到同 key 不同 query 会被自己换单守卫拦（误弹「放弃现场」）→ 页面内换单直接登记装载键不改 URL（POS ?copyFrom 惯例）
- 60 vue-draggable-plus 跨列表 group 拖拽 v-model 回写错位（事件层无辜）→ 跨容器拖拽用裸 SortableJS onEnd 读 DOM 终态自管；装配走容器 ref 回调 + 按区预生成稳定引用
- 59 隐藏/后台页面冻结 CSS 过渡时钟 → computedStyle 对过渡中属性返回起点值（假阴性）→ 先摘过渡类再触发再读，或只断言类名+规则存在
- 57 @theme 键名=去 --color- 前缀后的工具类后缀（--color-text-strong 生成 text-text-strong 而非 text-strong）→ 文字色键必须裸名
- 56 naive NDropdown 选项体不吃外部类（props.class 不落 DOM、render 字段也不被消费）→ 颜色定制用函数式 label 自绘节点
- 55 数值域相等判断禁用字符串形态枚举（'0.00' !== '0'）→ 数值比较（防 Number('') === 0 空串误判），字符串相等只配身份比较
- 54 伪元素负 inset 外伸计入 scrollHeight（幽灵滚动条）→ 绝对定位外伸都算可滚动溢出，scrollH 与内容差值排查
- 51 patchStyle 无条件重写 style（同值也写）→ 直写状态并入绑定真源，或改 Vue 渲染的合成元素彻底消除直写
- ㊿ 绕过状态层的 DOM 直写元素不能带响应式 :style（重渲染 patch 拉回绑定值）→ 高频附属指示器拆独立渲染单元
- ㊾ TanStack v9 受控切片同 tick 竞态（burst 读旧 store）→ 受控桥按意图差量合并，勿直写引擎快照
- ㊹ 自动化点不动 naive hover 下拉（teleport 菜单）→ 组件 setupState 直调兜底
- ㊵ 候选层 body+fixed：锚格正下方展开、不盖锚格 + 视口滚动即关闭 + 点击非空格即重开（层内滚动排除、teleport 断链 token 自声明）
- ㊳ 候选层吸顶表头三连（padding 天窗漏行、collapse 丢边框、scrollIntoView 不避让）→ 滚动容器零纵向 padding + separate 边框 + scroll-padding 避让
- ㊱ NTFS 大小写漂移 TS1261 / git add 大小写不符静默漏文件 → add 照抄 status 路径、commit 前核 status 清空
- ㉟㉞㉝㉜ 表格/组件四坑：页根三段式骨架（否则整页「崩了」）且高度链每层 flex 子项 min-h-0 / naive scoped 样式不生效走 attrs·props / 跳格后无焦点（函数 ref 卸载时序）/ SortableJS 合成事件 GUI 测试没反应
- ㉚㉘㉗ 表格与表单细节：拖宽列不出滚动条 → 滚动容器 contain: inline-size / NSelect #action 插槽焦点塌陷 / naive 数值·数组必填校验要显式 type
- ㉖⑳⑭⑦ 轻症四条：NScrollbar 外置 rail 滚动失效 / naive 日期 token 小写 yyyy / 异步候选回车选首条兜底 / Vite 预构建缓存陈旧致新端点 undefined

**后端与工程**
- 176 OR 的一条分支没索引 → 整条查询用不上另一条的 trgm GIN（BitmapOr 要求每条分支都有索引路径），品牌检索白建索引仍全表扫 → 兜底分支也要 trgm，判据是 EXPLAIN 出现 `BitmapOr` + 两个索引名（`probe:brand-search`）
- 175 money-core 的 `--dts` 生成物把类型退化成 any（`engine.ts` 默认导入 + `rules.ts` 命名导入 → `Decimal$1` 别名错位，`skipLibCheck` 吞掉）→ 全仓金额类型假绿，重建后才暴露 fund-ledger 15 处真错 → 统一改命名导入 `import { Decimal } from 'decimal.js'`，判据是两次构建 d.ts 哈希相等 + 四包 typecheck 全绿
- 174 幂等 completed 回填在业务事务**外**（拦截器用独立连接，提交后才拿得到响应体）——中间进程被杀、租约到期重跑 = create 型双单（新单号绕开唯一索引）→ 回填搬进业务事务（`completeIdempotency(tx, dto)`，count=0 抛 DATA_CONFLICT 整笔回滚），拦截器只兜未改造域并计数；**`defer(() => run(ctx, fn))` 会在 run 退出后才 subscribe、ALS 静默丢失**，必须 `run` 内手动 subscribe → 判据 `duringTx` 单测
- 173 商品批删先锁 products 再清 inventories（与单删/换单位编辑反向 = ABBA），且 `FOR UPDATE` 与 FK 的 `FOR KEY SHARE` 互斥 → POS 开单撞 40P01 → 锁序统一 inventories→products（`lockStockRows` 在前）、商品行降 `FOR NO KEY UPDATE`、两入口共用 `product-delete-core.ts` → 判据两个删除单测的 lock 调用顺序
- 172 Prisma `findMany({distinct})` 不是 SQL DISTINCT（实证：全量取回 + 内存去重，还多取 id 列）→ 200 商品批删时把该商品全部明细搬进 Node、单删峰值 7 条池连接 → 四表改 `groupBy` 串行取计数、单删先判流水短路 → 判据 `product-reference.test.ts`（桩里没有 findMany）
- 170 批量删除用「事务内普通读 + deleteMany」算差集：并发双删时差集恒为空、`deleted + skipped` 小于入参 → 事务内改 raw `SELECT … ORDER BY id FOR NO KEY UPDATE` 锁读（锁不到的行落 vanished，锁到手的行 count 必中）；保留 deleteMany 以留住 `guardDb` 的 P2003 映射；别名必须 `AS "unitId"` 对齐 TS 字段（漏了得 undefined→NaN，`$queryRaw<T>` 不校验）→ 判据 `product-batch.service.test.ts`
- 171 删除审计复用「成本不进快照」的公共口径 + 价格史 `ON DELETE CASCADE` → 成本价永久无痕；批量 `candidates` 只有 `{id,name}` → 单删换删除专用 `productDeleteSnapshot`（12 字段 + purchasePrice）、批量扩成 7 字段 + `attempted`；审计与删除同事务（`opLog.log(entry,{tx})` 不吞错）、快照取事务内锁读，`detail` 体量靠列表裁剪（`LOG_DETAIL_PREVIEW_MAX`）→ 判据 `product-audit.test.ts` + 两个删除单测
- 169 改价链路五处隐式契约失效：`$transaction(fn)` 默认 5s 盖过 PG 30s 刹车（→ `businessTxOptions()` 作第二参）、池排队/等锁/事务超时三义同码同文案（→ UNAVAILABLE+retryAfterMs / 行锁被占用 / 操作等待超时）、契约 `.optional()` 表达不了「清空进货价」（→ `.nullable()` + `!== undefined` 三态）、`take:100` 静默截断且删后返空列表（→ `hasMore` + NOT_FOUND）、撤销无条件覆盖他人新价（→ `expectedSalePrice`/`expectedPurchasePrice` 锁内比对回 `PRODUCT_PRICE_CHANGED`）→ 判据 `probe:price-lock` + `product.service.update.test.ts` + `guard-db.test.ts`
- 165 商品删除的引用口径三处不一致：销售明细可空外键默认 SetNull（退货已显式 Restrict）、单删只查流水/库存而批删查四类单据、`qty>0` 与 purge 的 `qty<=0` 让负库存被静默删掉 → 迁移改 `ON DELETE RESTRICT`；`findReferencedProductIds`（销售/进货/退货/盘点四表）单删批删共用；库存判定改"非零"，FK 文案中性化 → 判据 `product.service.delete.test.ts` + `probe:schema`
- 167 商品批量「没变也涨版本」制造假冲突；分类删除对「已删」返回 success（api.md 要求 NOT_FOUND）；删除 FK 文案把所有失败都说成「被单据引用」；库存内部不变量抛裸 Error 落 500 → `updateManyAndReturn` 加真变化谓词并只记变更行；分类两处改 CATEGORY_NOT_FOUND；FK 文案改中性「瞬间有库存/单据挂上，请刷新重试」；裸 Error 改 DATA_CONFLICT；同步订正 api.md 的 500/1000 与「分类无 version」→ 判据 `product-batch.service.test.ts`
- 163 商品编辑三处「语义被折平」：`?? null` 把「省略=不改」折成「清空」→ 假价格历史（三态先问缺省还是清空）；换单位库存门槛在事务外（check-then-act）→ 搬进事务 + `lockStockRow` 占位/行锁；改价用字符串 `'12' !== '12.00'` 判「变了」→ 空写涨版本、误报冲突（金额一律数值比较）→ 判据 `product.service.update.test.ts`
- 161 容量类失败（池排队超时 / 预算耗尽 / 幂等回填失败）是「频率极低但用户已受损」，必须上告警而不是只进日志（`alerts.yml` 现 11 条，promtool 校验；promtool 在 Git Bash 要 `MSYS_NO_PATHCONV=1`）；重试策略按**业务有没有开始**分档——`SYSTEM_UNAVAILABLE`（业务还没开始）可由前端自动重试一次（`api/retry.ts`，≤1.2s、只一次），`SYSTEM_REQUEST_TIMEOUT`（可能写了一半）绝不自动重试；计数器是惰性序列，没发生过就没有该序列，`increase()` 取 0 是对的
- 159 45s 超时只从 `next.handle()` 起算，守卫的 DB 往返在计时之外（最坏 3×30s+45s=135s，浏览器 60s 就放弃）→ 中间件盖绝对 `deadlineAt`，全链只读 `remainingMs`，`withBudget` 剩余 ≤0 时**不启动** work 并回 `REQUEST_TIMEOUT`+`details.stage`；判据 `probe:request-budget`；另两处同源洞已收盘——PG 语句超时按剩余预算下推（57014 必须映射成 `REQUEST_TIMEOUT`）、`pg.Pool` 取连接必须 `connectionTimeoutMillis` 有界（默认 0 无限等，池满即整站挂起 → `SYSTEM_UNAVAILABLE`），判据 `probe:statement-budget`
- 157 超时只停等待、不取消业务→45s 后迟到的失败仍进全局过滤器，往已写出的响应写第二次（ERR_HTTP_HEADERS_SENT + 错误聚合误报）→ `catch()` 开头查 `res.headersSent || res.writableEnded` 直接忽略；判据 filter 单测 + `probe:idempotency-timeout` 日志干净
- 156 幂等键只回答「同一次提交」、不回答「同一份内容」→ 同键改内容被静默回放旧响应（「改了没生效」且日志全绿）；155 的回收把「已提交成功、只是响应没回写」的 pending 当僵尸抢走后整笔重跑 → `request_hash`（sha256(stableStringify(body))，键序/undefined/NaN 归一，全仓一份实现）+ 占位写指纹 + 回收加 `(request_hash IS NULL OR request_hash = $3)` + completed 撞指纹绝不回放、回 `details.idempotency`；回放数据损坏改「拒绝 + 先核对」（`unreplayable`）不再删行放行；回填失败补 `idempotency_complete_write_failures_total`；前端键落 sessionStorage（30min TTL 只在新键首次落盘时写 `at`，刷新不换键；**content-changed/unreplayable 必须换键**，completed 回放信封顺手带 `details.previous{id,code,name}`，弹窗说「已成功 + 编码/名称」而不是「可能已成功」）；判据 `probe:idempotency` + `probe:idempotency-timeout`（真 HTTP 超时整链）+ `write-paths-idempotency-ui`
- 155 幂等 pending 占位只在业务失败时释放，而 45s 超时是**外层** `timeout()` unsubscribe 内层流 → 内层 catchError 根本不执行 → 一次超时把该提交意图钉到 24h（前端 submitIntent 只在 onSuccess 重置）→ pending 加 180s 租约，命中已有占位时再发 `UPDATE ... WHERE status='pending' AND created_at < now()-租约 AND (request_hash IS NULL OR request_hash=$3)` 原子回收（count>0 的那一路才拿到所有权）；租约必须大于「请求上界 + 事务上界」，否则两个请求同时进业务就是双写；判据 `probe:idempotency`（含未到期不许抢、10 并发回收只 1 赢家）
- 154 被吞的异常（操作日志写失败）若把变量拼进 msg、或把 bigint 塞进 `ctx`（`JSON.stringify` 抛 → logger 降级成纯文本、明细全丢且"看起来正常"）→ msg 固定一句 + 明细进 ctx（bigint 先 `String()`）+ `audit_log_write_failures_total` 计数；降级兜底本身要有测试
- 152 探针「直接写主表」= 主表列集的第二份副本：加 NOT NULL 列（149 的 `dup_key`）后三个 probe 全炸，而 `tsconfig.include` 与 lint 都只扫 `src`、门禁又常被 `| tail` 吃掉退出码 → 加列/改唯一约束要 grep `server/scripts` 与 `e2e`；`gate` 里每条 `pnpm xxx` 先确认该层 package.json 真有此脚本；判绿看日志不看退出码
- 153 写后响应别「提交后再查」：写接口的响应必须在写事务内读全（`product/item/product-detail-row.ts` 的 `PRODUCT_DETAIL_INCLUDE` + `loadProductDetailRow(tx,id)`，与详情读共用），提交后回读撞上并发删除会把已成功的写报成「不存在」、用户重试又报「已存在同名同规格」；`RETURNING` 替代不了这次读（期初库存/INIT 流水在 `product.create` 之后才写）
- 151 引用一致性的锁口径要横向对齐：品牌在事务内 `FOR SHARE`、单位只在事务外预检 → 能建出挂「刚被停用单位」的商品（FK 只取 `FOR KEY SHARE`，与 `UPDATE status` 的 `FOR NO KEY UPDATE` 不冲突）→ `unit-reference.ts` 同构锁读 + 固定锁序 品牌→单位，事务外预检降级为「别白烧一个自动号」（只在取自动号时做），正确性全交事务内锁读
- 150 计数器水位是外部状态（表被清/旧备份恢复/回填只认纯数字码）→ 自动编码永久撞同一条，而取号在事务外、失败也 +1，缺口几千即长期不可用 → 自愈判据是**撞了编码唯一索引**（`bizDetails.uniqueField === 'code'`），不是错误码（P2002 取不到 target 时回落成 `CODE_EXISTS` 的可能是 dup_key，抬水位救不了还会白烧号）→ `resyncAutoCodeCounter`（`ON CONFLICT DO UPDATE SET seq = GREATEST(seq, MAX)`，不加 1）后只重取一次，手填/第二次仍撞原样抛；`probe:auto-code` 守水位不落后 + 50 并发无缺口
- 149 提示型防重（两级提示 + confirmed 放行 + 全表比对）的三个必然结局：并发同名双双成功、确认键绕过、比对池随目录线性变慢（3k 行 70ms 且在事务内持品牌锁）→ 确定性规则交给数据库：`products.dup_key`（名称|规格|品牌id 规范化拼接，分隔符 `\u0001`）+ 唯一索引，撞键按 `meta.target` 分档回查冲突行，`probe:dup-key` 守「索引在 + 全表键与重算值一致 + 同键插入被拒」；**键与 NULL 两个坑**：键里放品牌名就得改名后全表重算（放 brand_id 则改名零成本，全仓没有批量重算旁路——品牌合并已删），三列唯一索引在规格/品牌为 NULL 时互不冲突（约束等于不存在）
- 148 编码形态收进建档命令后，自动分配的 `P`+数字撞上自己新加的保留段闸门，全量自动建档失败 → 豁免必须是显式参数（`opts.codeGenerated`），别让规则前提隐含在调用方；字符集反例要用非 ASCII 非汉字字符（`A+B`/`A#1` 是合法码，测试会假通过）
- 147 清空进货价时价格历史（`to != null` 过滤）与操作日志（显式排除 purchasePrice）同时跳过 → 清空等于无痕 → `to_price` 放开可空、过滤条件改 `from !== to`；"某值为空就跳过"这类条件都要问：这个空是不是一次真实变更
- 146 同一批数据的校验分在两层做（行字段在 body schema、业务校验在服务层）→ 失败粒度不一致：一行名字空着就整批 400，编码错却只废一行 → 批量端点的 body 只守信封（元素是对象 + 条数上限），行内字段一律服务层逐行 `safeParse` 写进结果表；判据「N 行必返回 N 条结果、一行坏只坏一行」（坑 146）
- 145 粘贴文本里的换行/制表被"删掉"而非"换成空格" → 多行关键词与规格粘成一个词、搜不到（`stripInvisible` 是删除语义且含 `\t\n\r`）→ 单行域先 `[\t\n\r\v\f]`→空格再剥不可见，L0 只剥不拆词；判据"剥掉的那个字符原本是不是分隔符"
- 143 自动编码用「现有最大值 + 1」→ 删掉最大号再建档会重发同一个码，而单据行的 `product_code` 是快照、同一编码先后指两个商品（商品域 2026-10-31 改计数器取号）→ 发号要问「删了会不会还号」：单行计数器只增不退、取号在事务外（允许跳号）、`P`+数字做保留段让「系统分配」自证；建议号端点与「服务端分配」是两套并发模型，别硬凑
- 141 同域实体只有部分有 `version` → 差量契约 + 整份表单快照 = 后保存者静默盖掉前者改动、审计也看不出丢了什么（商品域 2026-10-31 补令牌）→ 令牌按实体清单横向对齐；**所有**写路径自增（只增校验的改价/批量也增），保存成功回填响应里的新版本
- 134 批量删除的 deleted/审计曾用「删除前 findMany 到的行」而非 `deleteMany` 的 count → 并发双删两路各报 N、合计 2N（实际删 0 行的一路也报 N；Prisma 7 无 `deleteManyAndReturn`）→ 返回值只认写语句的 count，审计记 `candidates`（尝试删除的行 + **名字**，行删后名字就查不到了）
- 132 `server/scripts/**` 不在 `tsconfig.include`（只 `["src"]`）→ 目录重构后脚本旧 import 路径 lint+typecheck 全绿，只有 gate 跑到该 probe 才 `MODULE_NOT_FOUND`；probe 必须真跑
- 128 品牌检索信息从 products.search_text 拆到 search_token（方案 A）→ 读侧两段式「先 brands 解析 brand_id 集合，再 products 单表 `search_text LIKE OR brand_id IN`」保 BitmapOr；跨表 OR 必废索引；改名不再批量重算（删 brand-rescore）；导入逐行事务内 lockBrandReference 复检；`probe:brand-search` 守索引
- 129 品牌/单位/分类编辑乐观锁用 version CAS（`updateManyAndReturn where id+version`，返回空数组再区分 NOT_FOUND/\*_VERSION_CONFLICT）——写与返回同一语句，别再 `updateMany`+回读（多一次往返且回读窗口会记错审计 after）；禁 updated_at 当令牌；品牌/单位唯一性预检删 assertNameAvailable，改 guardDb 捕 P2002 → refineNameConflict 回查定位文案
- 130 品牌删除幂等化（不存在=success）+ 引用存在预检（`findFirst` 命中即停，不再 count 拼文案）+ version CAS（`deleteMany where id+version`，count=0 再区分「并发已删→幂等」/BRAND_VERSION_CONFLICT）；FK 兜底码按语义 IN_USE（含分类删除）；UI `remove(id, version)` 传 row.version
- 126 域改名的三种落库副本（日志 module varchar / queryKey 缓存键 / 浏览器 localStorage 里的页签 cacheName；原第四种「DB 权限 jsonb」随权限码删除退役）编译器全不管 → 日志走**纠正性回填迁移**（不让别名兼容层常驻）；页签靠启动期 `reconcileTabRecords` 自愈 + `openTab` 归一签补刷新 cacheName；改完 grep 白名单显式列
- 125/123 批量写入与锁序：改 N 行前先算「N 取契约上限时事务跑多久」——逐行发 SQL 约 3~9ms/行，`STOCKTAKE_SAVE_MAX=5000` 必撞 Prisma 交互事务默认 5s（P2028）→ 正解 `lockStockRows`（一条 `IN (...) ORDER BY id FOR UPDATE` 锁全量）+ 单条 `UPDATE ... FROM (VALUES)` 写回 + 单条 `INSERT ... VALUES` 写流水，语句数与行数无关；**同类资源锁序全仓一个口径**。判据 `pnpm probe:stocktake`（看边际 ms/行）
- 124/122/121/120/119/118 可观测性六坑：并发冲突码是 **P2034（ORM）/P2010（raw）**，不映射就落 500「系统繁忙」——可重试错误给 200+业务码；Prisma 7 无 `$poolStats`（须自持 `pg.Pool` + 接 `onPoolError`）；指标与 requestId 必须是 Express 中间件且**排在 `useBodyParser` 之前**（否则 5xx 恒 0、401/403/404 不可见）→ `pnpm probe:metrics` 造故障断言。**空 `catch {}` 把"没实现"伪装成"没问题"**；`$queryRaw` 读 `void` 列必炸 P2010，而 P2010 取不到原始码时万不可当并发冲突（真 bug 被翻译成"请稍后重试"），锁/副作用类 SQL 用 `$executeRaw`
- 109/108 `optional()` 只表示"字段可缺省"不是"可置空" → 可空文本用 `nullableTextField().optional()`（undefined=不改、null=清空，禁 `.default(null)`）；共用原语的错误码按域注入。派生列竞态=事务外读源值+改名只重算"当时已存在"的行 → 读侧 `FOR SHARE` 与写侧 `FOR UPDATE` 互斥；N 行重算用单条 `UPDATE ... FROM (VALUES ...)`，禁 `Promise.all(map(updateMany))`（单连接无并行，撞 5s P2028）
- 106 「去符号」用替换实现时零宽字符变空格拆词（脏名字搜不到）→ 剥除类规则先于替换类规则执行（normalize 先 stripInvisible 再白名单替换）；"天然免疫"要拿词中间输入实证
- 104/116 zod 两条：refine 前道失败不短路 → `dec()` 等会抛的判定裸进 refine 会把 VALIDATION_FAILED 炸成 500（catch 兜 false；**zod 4.5.4 的 safeParse 不吞 refine 抛错**，管道另需 try/catch 兜，坑 121）；数组入参只写 `.min(1)` 等于把体量交给 2MB body 与 DB 超时裁决（几千行撞 45s 整单回滚）→ 每个 `z.array` 必须有 `.max()`，走 `ORDER_ITEMS_MAX`/`STOCKTAKE_SAVE_MAX`
- 98 手写迁移建完表必须**反向补 schema 模型**（schema 是声明式目标态，库里多出来的对象 `migrate dev` 会 DROP）→ 用 `migrate diff --from-config-datasource --to-schema` 验漂移为 0；残留的 trgm DROP 是坑 61 已知误报
- 97 备份「魔数对」≠「能恢复」：`pnpm drill:backup` 真恢复一次（行数+金额合计逐项比对+对账十式），建议每月跑；Node 里重定向用 `openSync` fd 传 stdio，别用 bash -c（Windows WSL relay）/cmd /c（盘符路径报错）
- 96/127 「本地能跑」≠「能部署」：client/Dockerfile 曾整个缺失 + 漏 tsconfig.base.json + 漏 prisma generate + .dockerignore 误排 generated → 生产镜像从未构建成功。`pnpm check:deploy`（13 项断言）挂 lint + CI 跑两个 docker build。**另一面同理：排除规则要拿产物核实**——`tsconfig.build.json` 只排 `*.spec.ts` 而全仓测试叫 `*.test.ts`，36 个单测被编进 dist 却处处"绿" → exclude 两个后缀都列，判据是 `find dist -name "*.test.js"` 为 0 且测试源仍 36
- 95 页面禁浮点金额算术（`Number(x).toFixed(2)` / `Math.round(n*100)/100`）：落库有服务端重算所以一直对，但预览与单据差一分 → 一律走 utils/money，check-design-tokens 规则十一自动拦
- 94 同一业务规则写两份必漂移（前端镜像层 vs 内核）：抄时一致≠以后一致 → 加跨包随机对拍测试锁"该一致处一致"，并单独锁有意的宽松差异；`instanceof` 判 Decimal 实例在各 clone 间恒真，已两处改 constructor
- 93 对账脚本禁用 psql 退出码判定（查询成功即 0，差异是结果不是错误）→ 判定写在生成 SQL 的 DO 块里 `RAISE EXCEPTION`；恒等式只定义一处（CHECKS → emit → check 防漂移），检查器不能有两份手写
- 92/91 并发锁两条：盘点「读账面→changeStock」中间有窗口（读快照、算差值、写回必须同一把锁内，否则差值把过期读数固化成增量）；行锁保护不了不存在的行——「查不到就 create」并发撞唯一键 → 先 `INSERT ... ON CONFLICT DO NOTHING` 再 `FOR UPDATE`，「全局唯一」交给 DB 部分唯一索引 + guardDb
- 90/87 外键两条：多态外键（biz_type + biz_id）的 type 必须足以单值确定目标表——裸 `reverse` 代表三种来源 → 流水串到无关单据（进货冲正显示销售单号），拆叶子值 + 数据迁移回填；删客户抹掉赊账应收（`customer_id` SET NULL 让单据脱离全部余额聚合）→ 改 RESTRICT + 删除前预检销售/退货/收款/期初四类引用。余额/库存由他表推导的实体，外键都该 RESTRICT
- 89/85/84 金额内核三条：`dec()` 放行外部 Decimal 实例会继承其 precision（Prisma = 20）→ 必须 `constructor === MoneyDecimal` 判定后归一（`instanceof` 在 decimal.js 各 clone 间恒真，等于没判）；`round2` 带 DB 位宽语义（内含 guard2）只配金额，比率/百分数用 `toDecimalPlaces`；`dec(0)` 传 number 会抛（全域禁 number），兜底常量用 `dec('0')`
- 88 报表销售额禁用 `Σ(total_amount − tax_total)`（折前税 vs 折后净额不同基，有优惠即错、全免单出负值炸页面）→ 聚合复用 `invoiceReference`；维度汇总必须能互相对账（自定义行 LEFT JOIN、单数 COUNT DISTINCT、金额按数值排序）
- 86 幂等占位是租约不是墓碑：业务失败必须删 pending（否则一次校验错把提交意图钉死 24h，超退确认同键重提必挂）→ 成功回填 completed、异常 `catchError` 释放；scope 必须含 userId（漏了则跨用户互串响应体）、回放 `JSON.parse` 要兜底（脏数据即删行放行，不能 500）
- 83 单号「MAX+1 + 撞了重试」= 把冲突留给运行时（50 并发重试 247 次、46/50）→ 正解是计数器表原子取号（`ON CONFLICT DO UPDATE RETURNING`）；取号**必须在业务事务外**（否则行锁持到 commit、同天开单串行化近 20 倍），代价是允许跳号
- 82/81 防重与计数都必须落库原子化：「防重复提交」只靠前端置灰=体验层概率防重，不是契约保证（绕过 UI/响应丢失重试必产生双单）→ 服务端 `X-Idempotency-Key` + `(scope,key)` 原子占位（Guard 非 Interceptor、`ON CONFLICT DO NOTHING` 非先查后插）；限流/配额/计数状态放内存 → 重启清零、多实例各算各的，落库且 `increment` 用单条原子 SQL（读-改-写并发丢计数=悄悄放宽阈值）
- 79 只增表的"数据库层不可篡改"：superuser 与**表属主**都绕过 ACL（REVOKE 后 has_table_privilege 仍 true）→ 唯一有效形态是应用用**非属主普通角色**连接；验证要用真实 DELETE 试权限，不信 has_table_privilege
- 77 框架默认与业务契约的隐含假设打架（body 默认 100KB vs 导入契约 1000 行）→ 批量端点先对齐两侧上限；非 HttpException 的 HTTP 风格错误（http-errors 的 413）按 `status` 属性识别，不按类型
- 78 安全头两侧都要配：只加 NestJS 时生产页面（nginx 直接托管）仍裸奔；且 HTTP 站点发 CSP `upgrade-insecure-requests`/HSTS 会让子资源被升级到不存在的 https:// → 按 `HTTPS_ENABLED` 分流
- 76/74/75 时间与令牌三条：同一事务多列取时点须同源；乐观锁令牌禁用秒级 `updated_at` 渲染串，用 `version` 整型 + CAS；日期入参只校验字形不校验日历 → `'2026-02-31'` 在 JS 里宽松进位成 3/3（静默改日）、raw SQL 里 500，新端点直接用 `dateString`（已含日历 refine）
- 73 Prisma Date 参数是不带偏移的 UTC 墙钟文本，timestamptz 列按会话时区解释（非 UTC 即错 8h）→ 会话时区三层钉死（compose command / 连接参数 options / 启动断言非 UTC 拒启）；raw SQL 用 ISO 带 Z 串 + ::timestamptz、禁 ::timestamp；ALTER timestamp→timestamptz 必带 USING AT TIME ZONE 'UTC'
- 64 可负字段误配非负 canonical 校验（金额/数量同理）→ 一条负值记录让整个列表 zod parse 失败静默空表（只炸读端）→ 金额用 signedMoneySchema/DtoSchema、数量用 quantitySchema/DtoSchema
- ㊻㊸ 聚合与 raw SQL 两条：订单级金额与明细 join 聚合会扇出重复计数 → 两类聚合各用标量子查询分开；PG VALUES 列别名禁类型标注 → cast 只能写每行元组内（preview/execute 分路径各自真发一次）
- ⑪ 时间窗口参数形态配列类型：@db.Date 列传日期串/parseDate（UTC 零点），时刻列 ORM 传 beijingDayStart 瞬间、raw SQL 传 ISO 带 Z 串 + ::timestamptz（禁 ::timestamp）——错配即"今日"变"昨日"或错 8 小时
- ㊶⑬⑩⑧③ 契约与工程七条：多文件 prisma schema 的 output 以 schema/ 目录为基准（比单文件深一层）/ SQL 乘法 scale 相加 → ROUND 收口 / 共用 DTO 增字段 → 核对全部引用端点 / 含 refine 的 object 禁 omit·pick·partial·merge 与覆盖键的 extend（加新键的 extend、safeExtend 可用；`tsc` 不拦这句，护栏在契约包 `tests/schema-tail-safety.test.ts`，口径见 api.md「对象级 refine 只许落在终端 schema」）/ 契约包循环导入 → server 启动崩 / **链式 transform 不等于可缺省**——`.transform().pipe().transform()` 仍是必填 schema，要「留空即自动」必须末尾显式 `.optional()`（坑 142）/ **全角字母数字在 L0 一次转干净**——全角 `Ｐ1001` 冒充系统保留段、全角内容在搜索白名单里被整段丢成空格（坑 144）→ 所有文本入口 `cleanText`/`toSingleLine`/`toMultiLine` 统一把 `Ａ-Ｚａ-ｚ０-９` 转半角（唯一会改可见字符的处理），之后编码走 `isIdentifierCharset` 白名单拒、名称原样存；全角标点/空格/希腊字母不转，宽度只在判重键 `toCompareKey` 与搜索 `normalize` 上折；归一/判定只许一处实现（口径见 text.md）

## 文档地图

| 要做什么 | 读哪里 |
|---|---|
| 产品功能范围 / 页面交互细节 | docs/REQUIREMENTS.md 第 3、4 节 |
| 表结构 / 字段设计 | docs/REQUIREMENTS.md 第 5 节 |
| 业务规则与公式（库存/采购/销售/并发/一致性） | docs/REQUIREMENTS.md 第 6 节（A~E 五组） |
| 里程碑与验收标准 | docs/REQUIREMENTS.md 第 7 节 |
| 里程碑 GUI 验收清单（自检用） | docs/acceptance/M7.md |
| 技术栈 / 工程结构 / monorepo 规则 / 模块与页面代码组织 / **完整命令表** | docs/conventions/structure.md |
| **写迁移**（执行序 / 身份选择 / 模板 / 验收三条 / 六条红线）；**哪些 SQL 是手写、schema 表达不了的**（逐项登记册） | docs/conventions/migrations.md、docs/conventions/handwritten-sql.md（canonical） |
| API 协议 / 契约模式 / 错误码 / 常量与枚举；**文本清洗与搜索归一**（哪类字段用哪个归一件、编码为何保符号） | docs/conventions/api.md、docs/conventions/text.md |
| 前端通用约定（请求封装 / vue-query / 表单 / 页签 / toast / MoneyInput） | docs/conventions/frontend.md |
| Tailwind CSS v4 与设计 token（唯一登记表 tokens/registry.ts / 两个生成物 / naive 主题 / 刻度表 / 禁写清单） | docs/conventions/tailwind.md |
| ProTable 统一表格（双形态 / TanStack v9 状态桥 / 列工程 / 生产接入；唯一表格物种，只读文书/mini 表走 display 最小配置） | client/src/components/ui/pro-table/README.md（canonical） |
| 后端约定（Guard / 事务 / 库存入口 / 日志 / 配置 / 索引） | docs/conventions/backend.md |
| **新增/改造任何增删改查**（写命令九段执行序 / 读四形态 / 幂等矩阵 / 锁序 / 新增域验收清单） | docs/conventions/crud.md（canonical） |
| 测试约定、验收证据标准（什么算"测过了"）与 e2e 护栏 | docs/conventions/testing.md |
| 前端重构结论 / 抽象层复用入口 / 遗留项（已结项，再动前端结构时先读） | docs/refactor-backlog.md |
| 部署（compose / 备份 / 打印 / 针打坑） | docs/conventions/deployment.md |
| 金额域设计（口径 / wire 格式 / 分摊 / 对账） | docs/conventions/money.md（实现层 @butler/money-core） |
| 踩坑全文（症状 / 根因 / 处置 / 教训） | docs/pitfalls.md |
| Naive UI 组件 API/示例存疑 | 官方文档 naiveui.com（中文）；写不熟的组件先查再写，注意 prop 名差异（allowClear→clearable、showSearch→filterable 等） |

## 用户直接约束（每次会话必守）

- **注释风格（2026-09-06 起）**：单行注释一律用 `//`，不用 `/** */`；不给导出加 `@deprecated` 标注（VSCode 会显示"已弃用"提示）——废弃/过渡语义靠文档与命名说明表达。
- **admin 账号密码归用户管理，AI 禁止修改**（2026-09-01 起当前密码为 `123456`，用户自设）。GUI 自检需要登录时直接用已知密码；若任何场景必须改密，测完立即改回原密码并明确告知用户。seed 里的初始密码 `admin123456` 仅在全新建库 seed 时生效，seed 后不要重设。
- **GUI 自检里的破坏性操作只碰自己刚建的临时数据**（2026-09-10 起，起因：验证批量删除时凭列表外观假设"墙壁开关"有库存会被跳过，实际它无流水无库存被真删）：删除/作废/批量状态类验证，目标一律是本次会话创建的临时记录；需要"被拦截/跳过"分支时先用接口核实目标数据的流水/库存状态，或改用接口级验证，禁止对既有业务数据做假设。
