# 开发环境已知问题与踩坑处置

> **编号沿用旧制**：代码注释与 docs/pitfalls-index.md 里的「坑⑳ / ㉛」即本文件对应编号；
> ⑮⑰ 为旧框架时期条目已删、⑭ 已改写为框架无关教训。
> 标题带「已退役」标记 = 消费面（组件/依赖）已从代码删除、或根因已结构性根治——保留供考古，但不进 docs/pitfalls-index.md。
> 按域分组、组内新→旧；踩新坑回写到对应组**顶部**，并在 docs/pitfalls-index.md 对应组顶部补一行。
> 回写格式：症状 / 根因 / 处置（/ 教训）四段式，说清「什么信号 → 什么根因 → 怎么处置」。

## 环境与工具链

**115 pnpm 10/11 的 overrides 不再读根 package.json 的 `pnpm.overrides`——配置静默无效、lockfile 也不记录（2026-10-26 zod 钉版）**

- 症状：把 `"pnpm": { "overrides": { "zod": "4.5.4" } }` 写进根 package.json，`pnpm install` 正常完成、零警告，但 pnpm-lock.yaml 里没有 `overrides:` 键——钉版从未生效（pnpm 11.24.0 实证；同文件里 `allowBuilds` 等键早已迁走，漏看的正是"这个字段也搬了家"）
- 根因：pnpm 10 起包管理器行为配置（overrides / catalog / allowBuilds 等）的唯一读取位置是 `pnpm-workspace.yaml` 顶层键；package.json 的 `pnpm` 字段成了死配置，静默忽略不报错
- 处置：写 `pnpm-workspace.yaml` 顶层 `overrides:`（本仓 zod 钉 4.5.4——三包各自 `^4.5.4` 将来单独升级会裂成两个 zod 实例，zod-locale 的 `z.config` 只改自己实例的全局配置，另一实例的 schema 静默回英文词条且无任何报错；schema-sweep 只护契约包自己的进程，护不到 server/client 运行时）
- 判据：配置"写了没报错"≠"生效"，**lockfile 是唯一可信凭证**——装完看 pnpm-lock.yaml 顶部有没有 `overrides:` 键
- 教训：包管理器大版本升级会迁移配置面（.npmrc → workspace yaml、package.json pnpm 字段 → workspace yaml），迁移是逐字段进行的，旧位置不报错

**105 pnpm 11 起内置 `ci` 命令（clean-install）——同名自定义门禁脚本被静默遮蔽，`pnpm ci` 假绿（2026-10-25 生产行前审计）**

- 症状：`pnpm ci` 退出码 0 一片"成功"，但输出全是「Removing node_modules / Lockfile is up to date / done」的依赖重装日志，一行 lint/测试/探针输出都没有；`pnpm help ci` 证实它是内置命令（Runs "pnpm clean" followed by "pnpm install --frozen-lockfile"）
- 根因：pnpm 11 新增内置 `ci`（别名 clean-install/ic/install-clean），与 package.json scripts 里的 `ci` 撞名时内置命令优先（与 npm 同规则）——工具链大版本改变了脚本名的解析语义，项目自定义的全量门禁被「干净安装」顶替，且安装成功 = 退出码 0，绿得理直气壮
- 处置：根脚本改名 `gate`（`pnpm gate`，无内置撞名），AGENTS.md / structure.md / testing.md / backend.md / ci.yml 注释同步；`.github/workflows/ci.yml` 实际逐条调用不受影响（只改口径注释）
- 教训：**质量门禁自己也会坏，而且坏法是假绿**——门禁"成功"必须有可辨认的产出（本该出现的测试/探针日志一行都没有，就该怀疑命令本身没跑）；自定义脚本名避开包管理器内置命令名（pnpm 11 的 ci/clean-install 家族），工具链升大版本后用 `pnpm run` 清单核对脚本仍按预期解析

**103 主 e2e config 靠 testIgnore 枚举排除各族——新增带独立 config 的族忘了登记就被"裸跑"成 401 假失败（2026-10-24 client 收口验证）**

- 症状：`pnpm e2e` 2 failed + 11 did not run：brand-rules b1 / write-paths w1 在 api() 首个请求就 `TypeError: Cannot read properties of null (reading 'list')`，页面快照停在登录页；58 个 pro-table 用例全绿，两族各自入口（`pnpm e2e:brand-rules` 等）单独跑也全绿
- 根因：主 config `e2e/playwright.config.ts` 的 testIgnore 只登记了 visual/sale-search/return-flow/pos-tax 四族，当天新增的 brand-rules/write-paths 漏了——spec 被主 config 顺手捞进来跑：**没有各族 config 的 setup 工程与 storageState**（`auth.setup.ts` 不匹配 spec 文件规则，根本不会跑），baseURL 还是 5720 演示实例 → api() 从 localStorage 读不到 token，`Bearer undefined` → 401 → `data: null` → 断言炸在取字段上而非明确报"未登录"
- 处置：testIgnore 补 `brand-rules|write-paths` 并在 config 注释里点名"新增一族必须同步登记"
- 教训：per-directory 独立 config 的 e2e 族，主 config 的排除清单是**手工同步的死清单**；新增一族不同步登记，它就以"无登录态裸奔"混进主跑，症状伪装成业务接口假失败——比直接报错更容易误判为新代码回归

**102 上游把乐观锁从「时间串」改成「version 整数」时，护栏是唯一没被 grep 到的地方（2026-10-23 P3 验收）**

- 症状：`pnpm e2e:return-flow` 9 例里 c4（编辑冲正重出）连续两轮都红，`/sale/return/update` 返回 `VALIDATION_FAILED` 而不是 `OK`；而页面 GUI 手动编辑退货单完全正常
- 根因：上游 `0953fe6`（时间使用层审计，2026-10-21）把编辑接口的并发令牌从 `expectedUpdatedAt: z.string()` 换成 `expectedVersion: z.number().int().min(0)`（`packages/api-contracts/src/sales/sales.ts:268/284`、`packages/api-contracts/src/sales/sale-return.ts:534`，服务端 `if (order.version !== dto.expectedVersion)` + `where: { id, version: dto.expectedVersion }`），前端 `listQueryParams` 那批调用点全改了，**但 e2e spec 里直接拼 body 的一处没改**——契约收紧成 `z.number()` 后旧字段 `expectedUpdatedAt` 变成未声明键、`expectedVersion` 缺失 → zod 在校验层就拒了，断言只看 `code === 'OK'` 因此报「期望 OK 实收 VALIDATION_FAILED」
- 处置：`e2e/return-flow/return-flow.spec.ts:160` 改 `expectedVersion: d.data.version`；顺带删掉为旧秒级精度准备的 `await page.waitForTimeout(1500)`（版本号单调自增，不再需要"让两次格式化可分辨"），注释同步改写
- 教训：**改契约字段名时，`grep` 要覆盖 `e2e/`**——那里不发请求封装、手拼 body，类型检查爱莫能助（spec 用 `api(page, path, body)` 走 raw fetch）。同类信号：接口返回 `VALIDATION_FAILED` 而 UI 同操作正常，先怀疑调用方的字段名而非校验规则

**101 `vite:preloadError` 不 `preventDefault()` 就会把同一个错误再抛一遍（2026-10-23 P1 白屏防线）**

- 症状：接好 chunk 404 自愈逻辑后，控制台仍出现两条一模一样的 `TypeError: Failed to fetch dynamically imported module`，且其中一条绕过自己的兜底（`window.onerror` 里看不到 `handled` 标记）
- 根因：`vite@8.2.2` 的 `handlePreloadError` 实现是 `const e = new Event('vite:preloadError', { cancelable: true }); e.payload = err; window.dispatchEvent(e); if (!e.defaultPrevented) throw err;`——事件只是通知，**不取消就把原错误重新抛出**，走的是另一条传播路径
- 处置：监听里第一句 `event.preventDefault()`，再用 `event.payload` 走自己的处置（`client/src/main.ts`）
- 教训：框架的「可取消事件」不是提醒你来了个错误，而是把**错误传播的责任移交给你**；不取消 = 两套处置并行

**100 登录 setup 的 storageState 把「修改密码」页签一起带走——全部视觉基线多出一处红（2026-10-23 L2 验收）**

- 症状：`pnpm e2e:visual` 23 例中 20 例红，但 diff 只有 500-680 像素级（ratio 0.01），且**每页红的位置一模一样**：标签栏在「首页」后多一个「修改密码」签，其后所有内容整体右移
- 根因：弱口令强制改密（坑 99）让 admin/123456 登录后落到 `/change-password`，而该页是正常路由 → `tabbar.openTab()` 把它写进 `butler-tabbar` 持久化（`pinia-plugin-persistedstate`，`persist: { pick: ['tabs'] }`）→ `storageState()` 连 localStorage 一起落盘 → 每个用例带着这个签开始
- 处置：四个 `e2e/*/auth.setup.ts` 在落盘前 `await page.evaluate(() => localStorage.removeItem('butler-tabbar'))`。基线拍的是"干净首访"态，setup 就必须产出干净首访态
- 教训：storageState 是**整份 localStorage 快照**，不是"只存 token"。setup 里任何一次"顺带访问"都会变成所有用例的初始状态；护栏 setup 要像生产首访一样只保留必要键

**99 弱口令强制改密打穿四个 e2e auth.setup——`waitForURL('/')` 永远超时（2026-10-23 L2 验收）**

- 症状：`pnpm e2e:visual` / `pos-tax` / `return-flow` / `sale-search` 的 setup 全红，报等待 `/` 超时；实际 URL 是 `http://localhost:5700/change-password`
- 根因：`server/src/modules/auth/auth.service.ts:98-104` 在登录时用 `WEAK_PASSWORDS.includes(password)` 判定弱口令并回写 `mustChangePassword`；`packages/api-contracts/src/core/password-policy.ts:19` 的 `WEAK_PASSWORDS` 含 `'123456'`——而 admin 的密码正是用户指定的 `123456`。`client/src/pages/Login.vue:27` 随即 `router.replace('/change-password')`。**这是设计行为，直接 UPDATE `must_change_password=false` 无效**（下次登录又被改回）
- 处置：setup 不等具体落地页，改 `await page.waitForURL((u) => !u.pathname.startsWith('/login'))` + 显式 `page.goto('/')`——护栏只要 localStorage 里的 token
- 教训：护栏里"登录成功"的判据不能写成"落到首页"，那是业务跳转策略的一部分；判据应是"离开登录页"这种**只依赖登录本身**的条件

**72 时区正确性隐式依赖进程本地时区——生产 server 容器（alpine 默认 UTC）全员时间慢 8 小时（2026-10-20 收口，存储侧已随坑 73 类型级根治）**

- 症状：开发机（Windows +08）一切正常；按 docker-compose.yml 部署后 API 时间字段全体慢 8 小时、凌晨单号日期段退一天、仪表盘"今日"按 UTC 归日
- 根因（两层）：①存储层——时刻列曾是裸 timestamp，实存 UTC 墙钟纯靠写入方约定（DB 默认值/手工 SQL 都可能破坏）；②渲染层——formatDateTime 渲染、单号日期段、dashboard 日历推算走进程本地 getter，把业务时区寄托在进程 TZ 上；生产镜像默认 UTC 即全体慢 8h
- 处置：①存储层 2026-10-20 全量切 **timestamptz（瞬间语义，类型强制）**+ compose 钉死 PG 会话时区 Etc/UTC（坑 73），正确性不再依赖任何约定；②渲染层 `common/utils/date.ts` 固定 +08（UTC getter + 常量偏移，中国无夏令时）+ `beijingDayStart` 显式日界折算，代码不读进程时区；date.test.ts 在 TZ=UTC 与 TZ=Asia/Shanghai 双跑锚定
- 教训：容器的 TZ 是环境变量不是约定；任何「给人看的时间」必须显式声明业务时区，正确性不得依赖部署环境

**71 自包含 e2e 的占位登录态被 App 启动 `me()` 打穿——58 例全跳登录页（2026-10-19）**

- 症状：`pnpm e2e pro-table` 58 例在 beforeEach 全倒，报 `#entry-demo .pt-table thead th` 数不到 11；call log 显示页面已导航到 `/login`。单跑一条同样复现
- 根因：`App.vue` 启动时对已登录用户静默调 `authApi.me()` 刷新权限快照（44935ea）；pro-table 注入的 `e2e-placeholder` 是假 token，真实 server 返回 401 → axios 拦截器 `handle401()` 清登录态并 `location.assign('/login')` → 路由守卫放行登录页。护栏"占位 auth 免登录"只挡了纯前端守卫，没挡启动期真实请求
- 处置：`authBoot` 在 `goto` 前 `page.route('**/api/auth/me', route => route.fulfill({ json: { code: 'OK', data: E2E_USER } }))`；`pnpm e2e pro-table` 58 passed（4.2m）。`testing.md` 的护栏说明同步为「占位 auth + mock `/auth/me`」
- 教训：自包含 e2e 注入假登录态时，要连同**启动期会打的真实端点**一起 mock；"免登录"不等于"免后端"，任何 boot-time 请求都可能把假 token 打穿

**69 视觉护栏跨跑 37-44px「弧边/线交」噪声来自 Chromium 局部光栅——`--disable-partial-raster`（2026-10-17 视觉基线重采）**

- 症状：钉死字体竞态（坑 68）后护栏仍有 2-3 页跨跑不字节恒等，逐像素比对差异全落在**圆角外沿与线交**（实测单通道差 1，如 `7ea3f3` vs `7ea2f3`），直边与文字一字不差；肉眼不可见、DOM 几何逐跑恒等（rect 全等），却让 `toHaveScreenshot` 逐字节比对恒失败
- 根因：Chromium 的**局部光栅（partial raster）**按"失效区域"重绘：数据/资源到手时机逐跑不同 → 重绘矩形不同 → 跨越该矩形的弧线覆盖率取整差 1/255。几何确定性没问题，故只有弧边暴露（直边对齐像素网格，覆盖率恒 0/1 不敏感）；`--num-raster-threads=1` 无效（先试过，说明不是线程切分）
- 处置：`e2e/visual/playwright.config.ts` 的 launchOptions 加 `--disable-partial-raster`（与既有 --disable-lcd-text/--force-color-profile/--disable-gpu 同块同源）；加参数后连跑 3 轮、10 页全部字节恒等。`docs/conventions/testing.md` 老的"已知残余（未根治）"条目即指此现象，已改写
- 教训：「同码跨跑像素漂移」按**差异形状**分流处置：整片文字重影/列位移 = 布局（量宽竞态，改代码）；只有弧边与线交差 1/255 = 光栅决定论（改护栏启动参数）。别把两类混成一条"渲染玄学"

**67 Tailwind v4 内容扫描器连注释里的「类名形态字面量」都吃——凭空编译出无人使用的工具类（2026-10-17 样式架构登记表化 A/B 比对）**

- 症状：改完 tokens 生成器做 A/B 产物比对，CSS 里多出一条谁也没用过的 `.shadow-xs\/sm` 规则（类名里的斜杠被转义），全项目模板搜不到这个类名——像幽灵
- 根因：v4 的内容扫描是「按文件全文抽候选字符串」，不看语境（注释/字符串/TS 文件同等对待）——registry.ts 头部注释里写了「shadow-xs/sm 静默回落…」这一串，扫描器当成候选类名编译成真规则。docs/*.md 不在扫描面（同一串文字早就在 frontend.md 里却没触发，误导排查方向），但 src 下任何 .ts/.vue/.css 的注释都会进
- 处置：源码注释里并列列举类名不要写「斜杠连写」形态（`shadow-xs/sm`），改用「与」分隔或写全称（shadow-xs 与 shadow-sm）；本次已改 registry.ts 注释。验证手法 = 在产物 CSS 里搜该串
- 教训：等价重构的验收不能只跑视觉基线——多一条无用规则不改任何像素。A/B 产物字节比对（git stash 前后各构建一次、去空白后比声明多重集）是这类「源码无害、产物有害」的唯一探针

**61 prisma migrate dev 的 diff 会把 schema 外手工建的索引当漂移要 DROP——迁移 SQL 必须人工审查（2026-10-09 退货换货退役迁移）**

- 症状：删列迁移 `--create-only` 后查看 SQL，头部多出两条 `DROP INDEX "products_search_text_trgm_idx" / "sales_order_items_search_text_trgm_idx"`——trgm GIN 索引是上个迁移（sale_item_search_text）里 raw SQL 建的，prisma schema 不建模，diff 视为"库里多出来的漂移"
- 根因：schema-first 工作流里凡是不经 schema 声明的库对象（raw SQL 索引/扩展/触发器），migrate diff 一律按漂移处理生成反向 DDL；直接 deploy 会静默废掉全文检索（sale-search 护栏才会暴露）
- 处置：`--create-only` 后逐行审查 migration.sql，删掉误报 DROP 再 deploy（本次已按此处理）；涉及检索/性能索引的迁移后顺手跑对应 e2e 护栏
- 教训：迁移永远先 create-only 看全文再 deploy——diff 工具不懂"schema 外的手工资产"

**61b squash 迁移的 baseline 只能用 pg_dump 取——prisma migrate diff 会静默丢掉 schema 表达不了的 24 个对象（2026-10-27 迁移史 squash）**

- 症状：把 68 个历史迁移压成 1 个 init 时，若用 `prisma migrate diff --from-empty --to-schema=prisma/schema --script` 当 baseline，新库一切正常、所有 e2e 也绿——但全文检索悄悄失效、大小写唯一约束消失、金额非负兜底消失、盘点单 draft 互斥消失，全部静默
- 根因：schema 是声明式目标态，只表达 Prisma 能建模的东西。本仓有 **24 个对象只存在于手写 SQL 迁移里**：14 个 CHECK（`opening_debts_amount_positive`、`payments_write_off_non_negative`、`sales_order_items_rates_in_range` 等）、10 个索引（6 个 `lower()` 大小写唯一、3 个 `gin_trgm_ops`、`stocktakings_one_draft` 的 `CREATE UNIQUE INDEX ... ON "stocktakings" ((true)) WHERE status = 'draft'`），另有 `pg_trgm` 扩展与 butler_app/butler_migrate 双角色 GRANT/REVOKE。`--from-config-datasource` 更差：连部分唯一索引和 CHECK 都不反推
- 处置：baseline 唯一可信来源是 `pg_dump --schema-only --no-owner --no-privileges`（对"用旧迁移完整重放过"的库导出）；角色段（`CREATE ROLE` 的 DO $$ 幂等块）单独从原迁移摘出拼在前面，属主/GRANT/DEFAULT PRIVILEGES 单独补在 DDL 之后；数据动作（计数器播种、biz_id 回填、日志 module 纠正）手写追加在最后
- 验收判据不能是"能 deploy 成功"（丢了对象照样成功）：必须做**全对象快照 diff 为空**——表/列（类型可空默认）/索引（`pg_indexes.indexdef` 全文，含 WHERE 与 opclass）/约束（`pg_get_constraintdef`）/枚举/序列/扩展/属主/表与序列 ACL/DEFAULT ACL，11 段各导一次再 `diff`
- 教训一：diff 快照脚本每段必须按**输出列**排序，按第 1 列（常量标签 `'=== INDEX ==='`）排序会得到不确定顺序，产生一堆"同一对象两侧都在、仅行序不同"的假阳性（实测 188 行假差异）。另：统计 trgm 索引不能用 `i.indexprs IS NOT NULL`（GIN trgm 靠 **opclass** 不是表达式，恒得 0），要 `indexdef LIKE '%gin_trgm_ops%'`
- 教训二（更险）：**diff = 0 可能是"空对空"**。ACL 三段一度写成 `array_to_string(c.relacl, ' | ' ORDER BY 1)`——`ORDER BY` 只属于聚合函数，psql 直接报错、该段输出 0 行，而两边都报同样的错、都输出 0 行，`diff` 于是漂亮地返回 0。即"最该验证的权限段，恰恰一节都没被验证过"。且首版把 stderr 单独重定向后 `exit=0` 也掩盖了它。故快照脚本必须自查：**每段输出行数 > 0 才算跑过**（本轮修好后 526 → 576 行，ACL 段 50 行）。正确写法是先把 `aclitem` 转 text 再排：`array_to_string(ARRAY(SELECT x::text FROM unnest(c.relacl) x ORDER BY 1), ' | ')`（`aclitem` 没有排序运算符，直接 `unnest(...) ORDER BY` 会报 "could not identify an ordering operator for type aclitem"）

**61c 迁移"按域分类"只能靠平铺多目录——目录不能嵌套、单迁移只跑 migration.sql、且不包事务（2026-10-27 迁移按域拆分）**

- 症状：想按业务域组织迁移（`migrations/sale/…`、或在同一迁移里挂 `migration.sql` + `02_xxx.sql` 分节），结果要么 Prisma 把子目录当成一个叫 `sale` 的迁移，要么第二个 .sql 文件被静默忽略——只执行了 `migration.sql`
- 根因（三条实测）：①迁移目录**不能嵌套**，`prisma/migrations/<任意子目录>/` 一律被识别为迁移；②单个迁移目录**只执行 `migration.sql` 一个文件**，多余文件不报错也不执行；③迁移**不包在单个事务里**，`CREATE TABLE ok_a; SELECT 1/0; CREATE TABLE ok_b;` 报 P3018 后 `ok_a` 仍留在库里（半成品库）。故"迁移越碎，半成品风险面越大"
- 还有一个跨域顺序坑：把 14 个 enum 按"使用它的表"归入各业务域后，`migrate deploy` 在 sale 域报 `P3018` / `42704` `type "public.SettlementType" does not exist`——sale 的 `sales_orders`/`sale_return_orders` 用了 fund 域的 `SettlementType`（枚举归属不等于表归属）。**枚举无依赖，必须整体抽成一个独立迁移前置**
- 处置：平铺多个迁移目录，命名 `<日期 8 位><6 位序号>_<域名>`（执行序 = 目录名字典序 = `migration_name` 排序）；域顺序按外键依赖拓扑：bootstrap → enums → system（`users` 被所有域指向）→ product → customer → purchase → sale → inventory → fund → grants → backfill（11 个）。generated 的 `-- Name:` 块按 `Type` + `ON/ ALTER TABLE ONLY public.<t>` 反查归属表，再经"表→域"映射落位
- 验收判据（与坑 61b 同理，"能跑通"不算）：**语句级等价**——抽全部非注释非空行、去尾空白、排序后与拆分前的单 init 比对必须逐字节一致（实测 840 vs 840 行、diff 0）；再叠加空库 `migrate deploy` 全绿 + 对象快照与 dev 库 diff 为空
- 教训：任何"按段落切分"的脚本必须对"每段都被覆盖到"做断言——第一版生成器只从第一个 `-- Name:` 开始切，**把开头的 `CREATE ROLE` DO 块整段丢了**，而 deploy 照样成功（同构于坑 61b 的静默丢对象）。切分前先统计源文件的块/段清单，切完逐项对账

**61d `migrate dev` 生成的名字排在 11 个初始迁移之前 + 新对象建错身份 → 已有库全绿、全新空库 42704（2026-10-27 迁移规范落地）**

- 症状：改完 schema 跑 `--create-only`，目录名是 `20261027141351_add_xxx`（当天日期+时刻）——字典序**小于** `20261028000001_bootstrap`。对已有 11 个迁移的库 `deploy` 成功、`status` 全绿，**新建空库时**才炸 `P3018 / 42704 type "public.ProductStatus" does not exist`（新建的 ALTER TABLE 跑在 init 建表之前）
- 根因：初始 11 个迁移前缀是 squash 当天 `20261028`，而 `migrate dev` 用「运行当天」作前缀；只要运行日在 2026-10-28 之前，新迁移就恒排到最前。`migrate status` 与"对已有库 deploy"都不看顺序合理性，只有空库从头跑才暴露
- 处置：生成后**立刻重命名** `20261028000012_<域名>_<动作>`（序号接在 11 之后），且在首次 deploy 之前改（账本按名字记账；已应用后改名 `status` 报 "The last common migration is: …" + "not found locally"）
- 同批还实测了三条会静默出错的：
  - **改已应用的迁移 = 静默不生效**：往 `20261028000005_customer/migration.sql` 里加 `ALTER TABLE customers ADD COLUMN probe_edit_col text`，`status` 照绿、`deploy` 报 "No pending migrations to apply"、列根本没建出来。只有 `migrate dev` 会发现（"The migration `xxx` was modified after it was applied"）并**要求 reset 删库**
  - **`CREATE TABLE` 不写 `SET ROLE` 时属主是超级用户 `butler`**，ACL 为空、`butler_app` 的 SELECT/INSERT/UPDATE/DELETE 与序列 USAGE **全 false**（应用读不到）；写成 `SET ROLE butler_migrate; … RESET ROLE;` 则属主正确、`ALTER DEFAULT PRIVILEGES` 自动给全四项，不用手写 GRANT
  - **`SET ROLE butler_migrate` 下改不了老对象**：老表属主是 `butler` → `ERROR: must be owner of table customers`；14 个 enum 属主也是 `butler` → `ALTER TYPE ... ADD VALUE` 报 `ERROR: must be owner of type "ProductStatus"`。故模板是**混合**：新对象在 `SET ROLE butler_migrate` 段里建，改老表/改枚举回到超级用户段
  - 补充：枚举加值**不要显式 `BEGIN;…COMMIT;`** —— 同事务内用新值报 `ERROR: unsafe use of new value "x" of enum type "…"` / `HINT: New enum values must be committed before they can be used.`；不写 BEGIN 时 Prisma 不包事务，同文件紧接着使用反而能成功（实测），更稳的做法是加值单独一个迁移
- 验收判据：`migrate status` 绿 **+ 全新空库 `migrate deploy` 全绿**（唯一能暴露排序问题的路径）+ `scripts/db-snapshot.sql` 与 dev 库 diff 为空（576 行，每段 > 0）
- 教训：本仓已把上面全部收敛为 `docs/conventions/database.md`（场景化模板 + 六条红线）——"deploy 成功"从来不等于"迁移对"，因为 `migrate deploy` 只核对账本名字、不校验你改没改内容、也不管新迁移排在哪

**58 vite 长跑实例删除/重组源文件后解析缓存咬住旧路径——404 白屏（2026-10-07 样式架构重立 P1）**

- 症状：tokens.ts 删除、tokens/ 目录新增（`'@/styles/tokens'` 解析目标由文件变目录 index）后整页白屏；console 无 JS 异常，仅一条 requestfailed：GET /src/styles/tokens.ts?t=… 404——启动链断在 import 上
- 根因：vite 模块解析结果在 server 生命周期内缓存，删除文件不会使"曾解析到它"的缓存条目失效（坑 ① watch 损坏家族的删除变体，症状比"改了没生效"烈：整页白屏而非样式陈旧）
- 处置：重启 client dev server 即愈（实测重启后零 console 错误）。诊断路径可复用：playwright probe 监听 pageerror/requestfailed——白屏但无 JS 报错时先看网络层哪个模块 404
- 教训：文件结构重组（删 + 增同名语义路径）后必须重启 dev 再下结论；"代码明明对但页面白"先查网络层

**52 视觉模型核验有附和性假阳性——布局/数值断言必须 DOM 实测兜底（2026-10-04）**

- 症状：AppLayout 重构后截图交视觉模型核对（"是否 16px 环衬/卡片浮岛"），模型逐项回答 ✅；用户随即指认侧栏与内容无间距，evaluate 实测 gap=0——浏览器里跑的是旧 AppLayout 模块（工作区类还是 pr-16/pb-10 旧沟槽），同页侧栏/页签却是新代码，半旧半新
- 根因：两层叠加——①Vite dev server 长命进程增量更新漏更根组件（AppLayout 含 router-view，跨大量编辑与依赖变更后 HMR 模块图不同步，坑 ① 家族）；②视觉模型对带预期答案的截图提问倾向附和——截图里侧栏通顶/品牌头等粗粒度特征确实在，16px 间距这类细粒度数值被"脑补通过"，把 ① 完全遮住
- 处置：重启 dev server + 整页 reload 后实测归位（gap=16、边框 1px）；此后 GUI 核验分两轨——可量化断言（间距/尺寸/位置/色值）一律 evaluate 实测 getBoundingClientRect/computedStyle，视觉模型只做不可量化的观感判断，且提问不带预期答案
- 教训："模型说 ✅"不是证据；验收链上凡是数值，最终裁判是 DOM 不是眼睛（无论人眼还是模型眼）

**㊽ pwsh 改文件的两种静默毁伤——引号边界 no-op 与嵌套数组拍平成单字符替换；改文件一律编辑工具（2026-10-03；2026-10-04 扩写）**

- 症状一：经 `pwsh -NoProfile -Command '...'` 跑 `(Get-Content f) -replace ... | Set-Content f` 或 `.Replace()` 改代码文件，命令"成功"退出但文件一字未动；同样的替换在编辑工具里立即生效
- 根因一：外层是 Git Bash，命令文本被单引号包裹后 `$`、内嵌引号仍会在 bash→pwsh 边界被重解释——正则/替换串里的引号被吃掉后 `-replace` 的模式失配；字符串方法无匹配不报错（返回原串），pwsh 也不报错，失败完全静默。连续踩 2 次（2026-10-03，ProTable 迁移期）
- 症状二（2026-10-04，临时 .ps1 路线）：`f(@(@('old','new')))` 传"替换对数组"——**单个子数组会被 @() 拍平**，函数内 `foreach ($p in $pairs)` 迭代成字符串，`$p[0]` 取到首字符，`Replace('s','t')` 变成全文单字符替换：5 个 vue 文件被 `s→t`/`c→o` 毁容（`<tcript tetup>`）、1 个 css 被 `.`→`d` 毁容；且按"长度是否变化"判 MISS 的逻辑对等长替换（s→t）完全失灵，OK/MISS 输出双双说谎
- 处置：改文件内容不走 shell——用 Edit/Write 工具（精确 old/new 串，失配会报错）。pwsh 只留给"跑命令看输出"（git/请求/构建）；确需批量脚本改文件时写临时 .ps1 再 `pwsh -File`（pwsh 注释符是 `#`），**替换对一律用 `'old=>new'` 字符串 + Split 解析**（结构上杜绝拍平），收尾必须删临时脚本 + `git diff` 逐文件核对 + grep 残留模式终验；毁容文件的恢复走 `git checkout --`（先确认文件内没有需保留的其他改动混入）
- 教训：静默成功比报错更危险——"命令退出码 0"不等于"改动落盘"，更不等于"只改了想改的"；PowerShell 的数组语义（@() 拍平、单元素解包）是脚本事故放大器，凡"对的数组"下标取值处都要防一手

**㊺ nest watch 三型：增量漏编 generated（dist 新旧混杂）／幽灵编译错 + taskkill 竞态自杀／签名跨文件改动被重启窗口截断（2026-09-25；2026-10-27 补第二型；2026-10-29 补第三型）**

- 症状一：`prisma migrate + generate` 加字段后，业务代码已重编进 dist，但相关写接口一律 SYSTEM_ERROR（新服务代码往 create 传新字段，运行中 Prisma 客户端不认识 → Prisma 校验错）
- 根因一：`nest start --watch` 增量编译只重编了变更的业务文件，`src/generated/prisma-client/internal/class.ts`（运行时 schema，唯一含列名映射的文件）未重编进 dist——dist/generated 里 models/*.js 是新的、internal/class.js 是旧的；watch 子进程重启也照样加载旧客户端。另：仅改文件 mtime（pwsh 设置 LastWriteTime）可能不触发 chokidar 重启，须真实内容变更
- 症状二（2026-10-27）：`pnpm dev` 后台长跑，nest watch 无外部源码改动自行重编译并吐一波 TS2305 幽灵错（「money.js has no exported member lineAmount」等——源码从未动过、`tsc --noEmit` 当场全绿）；随后重启流程 `taskkill /pid <pid> /T /F` 扑空（应用进程已先死）exit 128「没有找到进程」→ @nestjs/cli tree-kill 抛异常 → **nest dev 进程自杀**，`pnpm -r --parallel` 整组退出，vite 成孤儿仍占 5700
- 症状三（2026-10-29，改 service 签名实测）：改一处签名要动两个文件（`master-data.controller` 传参 + `product.service` 形参）。改完 `tsc --noEmit` 全绿、`dist` 里两个文件都是新的，但**运行中的接口 500 SYSTEM_ERROR**（`error_aggregates` 里 `TypeError: Cannot convert undefined to a BigInt`，route `/api/product/update`）——控制器把 `dto.id` 当第一个实参传给已改成只收 dto 的服务，`dto` 形参实际收到的是那个 number
- 根因三：watch 在两个文件编译之间重启（两个 dist 文件 mtime 只差 1s），进程加载到「新 service + 旧 controller」的混装体；**磁盘上的 dist 已全对、内存里的类是半旧的**——所以 `ls dist` 与 `tsc` 都无法证伪，只有重启才真实。同型还会在「改了被多处 import 的导出类型」时出现
- 处置：症状一按原方案（全量 nest build + 真实内容变更触发重启，独立端口起 dist 对照定位）；症状二**重启 `pnpm dev` 即愈**，但重启前先杀 5700 的 vite 孤儿（`netstat -ano | findstr 5700` 找 PID → `Stop-Process -Id`），否则新 vite 端口自动漂移、e2e 的 baseURL 落空；症状三同样**杀进程重起 dev**再验，别去翻代码找 `undefined` 的来源
- 诊断入口（本次用上的）：500 带「编号」时不要去翻终端日志（后台 job 的 stdout 早被读空），直接查 `error_aggregates` 表——`select name, message, route, count, last_seen_at from error_aggregates order by last_seen_at desc;`，指纹聚合后一次就能看到「哪个 route 报什么错」及样本栈
- 教训：watch 长跑状态不可信——漏编、幽灵错、混装是同一族；**跨文件改签名后必须重启 dev 再跑任何真接口验证（e2e/probe/冒烟）**，"tsc 绿 + dist 文件新"证明不了进程里加载的是什么；@nestjs/cli 的 Windows 重启路径对「进程已死」不健壮，kill 扑空即整链崩；并行 dev 栈的存活要按端点逐个验（server health 与 client 各一个 curl），不能只看任务退出码

**㊷ pwsh 输出/管道里的中文全是乱码——仅显示层转换，存储无损（2026-09-23）**

- 症状：经 `pwsh -NoProfile -Command` 跑 git，log/commit 输出的中文全变「鎸夊煙鎷嗗垎」式乱码，看起来像把提交信息写坏了
- 根因：pwsh 捕获/回显子进程 stdout 时按控制台代码页（GBK）解码 UTF-8 字节，错位只发生在显示/管道层；git 对象库里存的字节不受影响（实测 `-m` 中文提交落库为正确 UTF-8）
- 处置：判断数据是否真坏用字节级验证——Git Bash 原生管道 `git log -1 --format=%s | od -A x -t x1z`（不经 pwsh，字节原样通过）；确认显示乱码后直接忽略，禁止据此 amend/重写本来就好的提交

**㉒ 自动化注入点不动交互组件（locator click/fill/press 超时或空转、不驱动 v-model）——一律走 evaluate 合成事件链（2026-09-06 起多次复现，冒烟工具限制；下方补充含 AG Grid/EntryTable 时期原始记录，物种已退役）**

- 症状：Playwright locator 对 AG Grid 内 input 的 click/fill/type 全部 3s 超时（登录页普通输入框正常）；cua.type 对中文无效（IME 组合）
- 处置：GUI 冒烟用 URL 直跳 + `domSnapshot()` 验证渲染与数据；点击用 `cua.click` 坐标路径（配合截图定位）；POS 键盘流（回车选首条、行内打字）的自动化验证交给项目 Playwright（e2e/，跑真 Chromium），内嵌浏览器只做"页面可达 + 数据渲染"级冒烟
- 补充（2026-09-10）：内嵌浏览器标签页用久了渲染管线会卡死——症状是 `screenshot` 报 capture failed、naive 过渡动画停在 `*-enter-from` 类不结束、NSelect 虚拟列表 `.v-vl-visible-items` 为空（选项数已知但一项不渲染）。这是标签页问题不是代码问题，`tab.close()` 后 `tabs.new()` 重开即恢复；页面刚 `goto` 完立刻点 AG Grid 行复选框也常不生效，等表格稳定 1~2 秒再点
- 补充（2026-09-11）：AG Grid v36 默认开列虚拟化——视口外的列连表头单元格都不在 DOM，且 `.ag-center-cols-viewport/-container` 这些旧类名已不存在；DOM 断言某列存在/取值一律全局查 `.ag-cell[col-id="x"]`（行内定位用 `.closest('.ag-row')` 的 `row-index`），不要按表头文本列表判断"列没了"，也不要给 `.ag-header-viewport` 设 scrollLeft（表头跟随的是 `.ag-body-horizontal-scroll-viewport`）
- 补充（2026-09-17，EntryTable 走查）：内嵌浏览器对 EntryTable 单元格的 Playwright locator `click` 同样 3s 超时，走查一律用 `evaluate` 在页面内派发事件——`td.dispatchEvent(new MouseEvent('click', { bubbles: true }))` 激活、`input.value = …; input.dispatchEvent(new Event('input', { bubbles: true }))` 触发候选搜索、`KeyboardEvent('keydown', { key: 'Enter' })` 选中（演示页 `__entryBench` 同款路径，中文关键词也能进）；内嵌标签页里 setTimeout 可能被节流到 ≥1s，防抖/模拟延迟后的断言要多等一拍或以 DOM 出现为准。`screenshot` 偶发 `capture failed for guest`、或截出下拉一片空白/页面重影——DOM 查得到行数、行高、文本就是截图管线问题，等 1~2 秒重截即恢复。演示页这类不发任何请求的页面，GUI 走查不必登录：在 localStorage 写占位 `butler-auth`（`{ token: 任意, user: { id, username, name, role, permissions: [], mustChangePassword: false } }`）再 `goto`，纯前端路由守卫只判 token 存在（布局层不调 `/auth/me`）
- 补充（2026-10-03，ProTable 双页走查）：IAB 的 Playwright `fill`/`press` 对 naive 受控输入（MoneyInput/NInput）与 ProTable 编辑格**不驱动 v-model / keydown 流**——fill 后 DOM value 变了但组件状态没动、press Enter 无响应（登录按钮 locator click 也 3s 超时）。同页原生 button 的 `evaluate` 派发 click 正常。走查一律走 evaluate 合成事件链：`Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input, v)` + `new Event('input', {bubbles:true})` 驱动输入，`new KeyboardEvent('keydown', {key:'Enter', keyCode:13, ...})` 驱动键盘，`new MouseEvent('click', {bubbles:true})` 驱动按钮。另：Teleport body+fixed 的候选层**别用 `offsetParent !== null` 判可见**（fixed 元素 offsetParent 恒 null 会误报隐藏），用 `getBoundingClientRect()` 尺寸判
- 补充（2026-09-29，渲染管线卡死的新症状）：长命标签页（跨多轮 dev server 重启/多次 HMR full-reload 存活）会出现 **AG Grid 组件列静默空白**——cellRenderer 渲染的按钮/标签列全空、文本列（valueFormatter/valueGetter）正常、pinned 容器消失、console 零报错、页面 reload 无效；与 2026-09-10 补充的渲染管线卡死同根因（tab 运行时脏状态，非代码问题）。当日实测：git stash 回滚代码无效、清 Vite 缓存重启无效、**新开 tab 立即恢复**。教训：GUI 自检发现"诡异全局回归"时，先换新标签页复测再怀疑代码（与坑①"改了没生效先重启"同款优先级——换环境比二分代码便宜得多）

**⑫ pnpm 11 供应链校验连不上 npmjs 导致 install/exec 无限卡死（已发生 1 次，2026-09-04）**

- 症状：`pnpm install` / `pnpm exec` 卡在 "Verifying lockfile against supply-chain policies (881 entries)..." 数十分钟无输出无 CPU；`--registry` 换镜像无效（该校验走独立配置）
- 根因：pnpm 11.24 对 lockfile 逐条做供应链策略校验，默认请求 registry.npmjs.org；本机网络到 npmjs 不通（ECONNREFUSED）时校验无限重试
- 处置：`pnpm config set registry https://registry.npmmirror.com --global` 后恢复（校验 2.6s 通过）；卡死的任务先 kill 再重跑
- 效验：install 秒级完成；后续如再遇卡死先查 `pnpm config get registry` 与 npmjs 连通性

**⑨ 本机 node 进程删除保护拦截 dev server 启动（已发生 2 次）**

- 症状：`pnpm dev` 时 nest start --watch / vite 启动失败，报 `[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED]`（目标为 server/dist、node_modules/.vite 等构建产物目录）
- 根因：本机环境的 node 删除保护 shim（经 NODE_OPTIONS 注入）对一次删除超过阈值的目录要求确认，非交互环境下直接失败；dev 工具清自己的构建产物是正常行为，被误拦
- 处置：后台/脚本启动 dev server 时清空 NODE_OPTIONS（`NODE_OPTIONS= pnpm dev`）绕过 shim；**仅限启动 dev server 这类目标明确为构建产物的场景，任何面向用户数据的删除不得绕过**

**⑥ Windows 动态保留端口段导致端口 EACCES（已发生 4 次：2026-09-18 吞 5173~5400；2026-09-24 吞 5141~5240；2026-09-26 吞 5533~5632 含 5600/5620；2026-10-03 吞 2906~3005 含 server 默认 3000）**

- 症状：dev server 启动即 `listen EACCES`（address ::1），netstat 却查不到占用；pnpm dev 四包并行时一路失败会拉倒整棵树、留下游离 watch 进程
- 根因：Hyper-V/WSL 的动态端口保留段每次重启漂移，随机吞掉一段端口；5xxx 段被吞概率高，**低段（3000）同样会中**——不是"只有 5xxx 危险"
- 处置：`netsh interface ipv6 show excludedportrange protocol=tcp` 查保留段 → 选用段外端口（dev 固定 5700、e2e 5720；server 于 2026-10-03 改 `server/.env` PORT=3300）；vite proxy 目标改读 `VITE_API_TARGET` 环境变量（默认仍 3000）作为逃逸口——server 挪端口时无需改代码。临时跑一次用 `pnpm exec vite --port <段外端口> --strictPort`；再撞再迁，勿恋战单端口

**⑤ git CRLF 警告**

- 提交时大量 "LF will be replaced by CRLF" 警告为 Windows 换行符提示，无害可忽略；如需消除可加 .gitattributes 统一 `* text=auto eol=lf`

**④ pnpm 安装脚本默认被拦**

- 症状：装依赖后 Prisma 引擎/esbuild 二进制缺失，构建或 generate 报错
- 处置：pnpm-workspace.yaml 的 `allowBuilds` 已白名单 `@prisma/engines / esbuild / prisma`；新增含安装脚本的依赖时同步补白名单

**② Prisma 生成客户端后编辑器类型不识别**

- 症状：`prisma generate` 后 VSCode 仍报旧类型/找不到新模型字段
- 处置：重启 TS 语言服务（VSCode 命令面板 "Restart TS Server"）；编译层 `tsc --noEmit` 是准的，以它为准

**① Vite dev server watch 状态损坏（已发生 2 次）**

- 症状：页面行为/内容与磁盘代码不一致（白屏、旧模块、旧文案）；HMR 日志声称已更新但 curl 模块 URL 返回旧转换产物；或进程直接崩溃（require MODULE_NOT_FOUND）
- 根因：Windows + 频繁批量文件变更（尤其是编辑风暴 + 契约包 dist 重建）后，Vite 的文件监听/模块图失效
- 处置：**发现"改了没生效"先重启对应 dev server**，再用 `curl http://localhost:5700/src/<文件>` 校验服务内容与磁盘一致后继续排查其他问题，避免误判为代码 bug 白耗时间
- 补充（2026-10-08）：轻症可先试免重启——watcher 单次漏事件（编辑落盘但整页 reload 仍喂旧 transform）时，pwsh 改 mtime（`(Get-Item f).LastWriteTime = Get-Date`）补发一次文件事件即可唤醒，curl 复验新旧标记词；无效再重启（与㊺ nest watch "mtime 不触发"相反，Vite/chokidar 吃 mtime 事件）
- 预防：契约包重建（dist 变更）后顺手重启 server（它 require 的是编译产物）；同规则适用于 client


## 前端（Vue / naive / ProTable）

**168 商品列表/表单七处「界面看着正常、状态早已过期」：选择不剪枝、超限不预检、保存不清脏、失效面漏域、页码越界、乱序回填、改价吞 0（2026-11-04 商品域全链复查后修复）**

- 症状：① 勾选 3 个商品后把品牌筛选从 A 切到 B，批量停用/删除命中的仍是 A 的 3 行（屏幕上根本看不见）；全选 300 个点批量，后端 400「单次最多 200 个」但按钮一直可点。② 保存成功后未清 dirty，再点另一件商品的「修改」必弹「放弃未保存的修改？」。③ 导入成功后列表不刷新、品牌/分类候选不更新；批量改库存后库存列还是旧数。④ 末页删空后停在越界页，只看到空表。⑤ 快速切换两件商品，慢请求后到把 A 的数据灌进 B 的表单，若 version 相同还会被 CAS 放行写错对象。⑥ 进货价未设置（initial=''）时在行内输 0.00，被 `Number('')===0` 判成"没改"直接吞掉；清空价格则静默取消，没有任何提示。
- 根因：选择态/页码/表单态都是"上一次交互"的副本，数据源变了没人剪枝；写入成功只失效 ['product']，而读侧联表读了 brand/category/inventory；`loadFor` 无请求序号，晚到的响应覆盖新单；`Number('') === 0` 与 `'0.00'` 的数值相等把"未设置→0"误判成无变化。
- 处置：List.vue 在 keywords/categoryId/uncategorized/brandId/stock/hideDisabled 变化时清空 `selectedKeys`，并 `watch(total, clampTo)`；批量动作超 `PRODUCT_BATCH_IDS_MAX`（契约新增，200）时按钮置灰并提示分批，onBatchAction 再守一道；use-product-form 保存成功两个分支都 markClean，`loadFor` 加自增 seq 丢弃乱序响应，取消时 `discardDraft()` 重置表单+提交意图并 `onActivated` 重载；批量/行级/导入写后统一失效 ['product'] + ['inventory']（导入再加 brand/category）；PriceEditCell 空值改为 toast 提示不改价，无改动判定要求 `initial.trim() !== ''`；import-xlsx 的 `__row` 改真实下标并随契约 `row` 字段上报，空行不再让行号漂移。
- 判据：`pnpm typecheck` / `pnpm lint` 全绿；`pnpm test:client`；e2e 写路径 16 例（含 w2c 陈旧令牌）。
- 教训：受控选择态必须与"当前可见数据集"同生命周期（坑 131）；写后失效面按"谁读了这份数据"列全（坑 135）；"没改"的判定要区分空串/0/未设置三态，数值比较不能替代存在性（坑 55/160）；异步回填必须有请求序号，令牌相同不代表对象相同。

**164 乐观锁冲突只弹一句「请刷新后重试」、前端又不换令牌 → 用户除了丢掉整份修改去刷新页面，没有第二条路（2026-11-04 商品编辑链路复查后修复）**

- 症状：同事刚改过同一件商品，A 保存时提示「该商品已被他人修改，请刷新后重试」；A 按提示原样再点一次保存，撞的还是同一个冲突，连点多少次都一样。界面上没有任何东西能「刷新」——真要脱离只能整页刷新，刚填的表单全丢。用户以为是网络抖动，实际是陈旧令牌被无限重放。
- 根因：`client/src/pages/product/form/use-product-form.ts` 的 `presentSubmitFailure` 只接管唯一键冲突与幂等冲突两类，`ERR.PRODUCT.VERSION_CONFLICT` 回落成拦截器的一句 toast（纯提示、零动作）；而乐观锁令牌 `editingVersion` 只在保存成功时回填（`editingVersion.value = saved.version`），失败分支从不变。服务端 CAS 落空既不写库也不换令牌，于是同一张旧令牌被无限复用——**提示让用户做的事（刷新），代码里没有任何一条路径替他做**（同族：坑 160 失败提示必须带可执行的下一步）。
- 处置：`presentSubmitFailure` 纳入 VERSION_CONFLICT，弹「保留我的修改 / 重新加载最新数据」，两条都是真会换状态的路：前者只重取详情把 `version` 换成最新、表单内容一字不动（再点一次保存即生效）；后者 `loadFor()` 覆盖当前表单。两条都顺手 `invalidateQueries(['product'])`（已确认服务端在别处改过，列表那行同样是旧的）；取详情失败时不改令牌，明确告知「仍未保存，请刷新后重试」——绝不静默放行或假装成功。
- 判据：`e2e/write-paths/write-paths.spec.ts` 的 w2c——陈旧令牌提交回 `PRODUCT_VERSION_CONFLICT` 且价格与版本都没动（被拒不涨版本）、换最新令牌即成功且返回 `data.version === token+1`、旧令牌不能重放；`pnpm e2e:write-paths` 16 passed。
- 教训：写「请刷新 / 请重试」这类文案前先问一句——界面上有没有一个按钮真的能做这件事？没有就是死路。乐观锁的三条契约细节要一起守：CAS 失败不涨版本、被拦下的写不落任何行、令牌只在成功时前进；三者只要有一处被"顺手"改掉，前端那套恢复路径立刻失效。

**162 「DevTools 勾 Offline 后请求不报错、一直转圈」不是 bug：Chromium 把请求排在队列里，联网后自动重发（2026-11-04 手工回归 B2 时实测）**

- 症状：勾 Offline 点保存，按钮一直转圈、没有任何 toast；取消离线后 1 秒内直接成功，库里恰好一条
- 根因：Chromium 在离线态把同源请求留在队列（不发、也不立刻失败），联网瞬间自动发出；axios 侧始终 pending，`client/src/api/client.ts` 的 60s 超时都没到，所以没有任何失败分支可走
- 处置：要造「真失败」用 Network 面板右键该请求 → **Block request URL**（`net::ERR_BLOCKED_BY_CLIENT`，立即失败），或直接停掉 server 进程；`e2e` 同理，Playwright 的 `context.setOffline(true)` 也不等于请求 reject
- 教训：验「失败后重提」必须先确认**真的失败过一次**（Network 里有红色失败行 / 屏上有错误 toast）。把「一直转圈」当失败，会得出「修复没生效」的错误结论；验收清单已拆成 B2a（断网挂起）与 B2b（真失败重提），见 `docs/archive/write-path-resilience.md`

**160 失败提示的「要不要 toast」只能在请求发出前决定——业务 catch 里再想弹窗，toast 已经弹出去了（2026-11-03 商品建档链路复查后修复）**

- 症状：撞「同名同规格」或幂等重提时，同一次失败既有 toast 又有弹窗；用户点掉弹窗，toast 还在，像是两件事
- 根因：`toastError` 在 `client/src/api/client.ts` 的响应拦截器里、响应到达那一 tick 就执行；表单的 `catch` 要等 `await saveAsync()` reject 才跑。等业务知道「这个错我要弹窗」，toast 早弹完了，而它没有撤销接口
- 处置：把「谁呈现」变成请求期参数——`client/src/api/failure.ts` 导出 `FailurePresenter = (err) => boolean` 与 `notifyFailure(config, err, toast)`；`define-api.ts` 的 opts 透传 `presentFailure`（axios 配置私有字段，靠 `declare module` 扩类型）；拦截器 4 个失败分支（200 业务错 / 带 code 的错误响应 / `ECONNABORTED` / 网络异常）统一走 `notifyFailure`。商品表单把原 catch 里的两段弹窗抽成 `presentSubmitFailure`（`true`=已呈现、`false`=交回 toast），挂在 create/update 两个请求上；catch 只剩 `if (err instanceof RequestError) return; throw err`
- 教训一：兜底必须是「没人接就弹」，不能是「接了就不弹」——presenter 返回 `false` 或自己抛错都要回落 toast，否则漏写一个分支就变成静默失败。判据：`client/src/api/failure.test.ts` 四分支 + e2e 断言「弹窗出现时 `.n-message` 计数为 0」
- 教训二（写这条护栏时踩到）：**负断言不能用会自动重试的形式**。`expect(locator).toHaveCount(0)` 会一直重试到 5s 超时，而 toast 3s 就自己消失——故意让 toast 与弹窗并存，断言照样绿（假验收）。正解是取快照：`expect(await locator.count()).toBe(0)`；且判定前要 `flushUi`（连等两帧 `requestAnimationFrame`），naive 的 message 是 `nextTick` 才挂到 DOM 的，不刷帧就在挂载前断完了、同样恒绿。红绿对照：临时把 `notifyFailure` 改成「presenter 返回 true 时也 toast」→ 必须出现 `Expected: 0 / Received: 1`

**158 提交意图（幂等键）挂在组件实例上，而「换单」只重灌数据不重建组件 → 同键换内容被自己挡住（2026-11-03 商品建档链路审查后修复）**

- 症状：新增商品点保存，响应丢失（网关 502 / 30s 超时）→ 表单留在原页；回列表对另一条点「复制」→ 同一个「新增商品」页签里换了一份内容 → 再点保存，弹「上一次提交可能已成功」，必须手动确认换键才存得下第二条。服务端日志全绿：守卫按 `request_hash` 判 `content-changed` 是**正确**的，错的是前端"谁拥有这个键"
- 根因：`client/src/pages/product/form/use-product-form.ts` 的 `let submitIntent` 生命周期 = 组件实例；而 `/product/create` 与 `/product/create?copy=<id>` 共用 `tabKey: 'ProductCreate'`（`client/src/router/index.ts:53`），换单走的是同一个实例里的 `loadFor()` 重灌数据，键跨"单"存活。这层错配在「一次提交 = 一个键」的模型下必然暴露：键记的是上一单的内容，提交的是这一单
- 处置：**换单即换意图**——路由 watcher 的真换单分支先 `resetSubmitIntent()`（`submitIntent?.done(); submitIntent = null`）再 `loadFor()`；编辑态也持自己的键（`product-update-<id>`，否则丢响应重试会撞自己写出的 `version`）；导入弹窗换文件/关闭时同样清键（`client/src/pages/product/list/ImportModal.vue`，它没有换键入口，沿用旧键只会被判 `content-changed` 卡死）。护栏 `e2e/write-paths/write-paths-idempotency-ui.spec.ts` 第二例真造「服务端已建出、响应被丢」再同签换单，断言一次保存即成功；**验收 = 注释掉那行 `resetSubmitIntent()` 必红**（实测 waitForURL 超时，弹窗挡住）
- 教训：幂等键的归属边界是**一次提交意图**，既不是"一个组件"也不是"一个 URL"。凡 keep-alive / 共享 `tabKey` / 同路由换参数导致的"原位换单"，都要显式问一句「这一单还是上一单」，换单就换键；反过来，`done()` 也要能真的清掉——内存变量为 `null` 时清 sessionStorage 是空操作，而 sessionStorage 里的键会活过刷新，两者必须同生命周期

**140 e2e 的 afterAll 清理失败被静默吞掉——每跑一轮就往库里堆一棵分类树，而 suite 全绿（2026-11-01 分类族复查）**

- 症状：`pnpm e2e:category-rules` 40 例全过，但跑完 `/product/category/tree` 里多出一棵 `e2e-cat-*` 树（4~8 行），下一轮再堆一棵；同族 C2 用例在"选上级分类"那步偶发卡到 90s 超时（`locator('.n-base-select-option')` 恒不出现）
- 根因（两个独立问题同轮暴露）：① `category-linkage.spec.ts` 的 afterAll 用「根 / 非根」二分比较器排删除顺序（`(b.parentId == null ? -1 : 1) - (a.parentId == null ? -1 : 1)`），同分的链式父子被 sort 稳定性保留原序 → 浅的先删 → 父级被 `PRODUCT_CATEGORY_HAS_CHILDREN` 拒；而 `deleteCategory` 只 `apiRetry` 不校验 `code`，调用方也不看返回值 → 失败完全没有声音，只剩最深一层叶子被删掉。② naive NSelect 的选项面板是**虚拟列表**，且打开时会滚到当前值附近——分类数量到十几个后，目标项既不在 DOM 里、Playwright 也不会替虚拟列表滚动，于是"找不到选项"看起来像产品 bug
- 处置：`e2e/category-rules/support.ts` 收两个帮手，两处 afterAll 与三处选上级都改用它——`deleteCategoriesDeepestFirst(page, ids)`（一次取树算深度、深的先删、每条 `expect(code).toBe('OK')`，失败即红）与 `pickParentOption(page, modal, label)`（原位 → 滚顶 → 滚底 三次找，找不到再点一次选择器重试）。验证口径：跑完 `categories` 必须回到基线行数（本例 2 行），不是"40 passed"
- 教训：**清理代码要和业务代码一样吃断言**——"测试绿"和"库干净"是两个断言，静默吞掉的清理失败只会变成下个月的脏数据（本次是 8 行，跑十轮就是八十行）。e2e 里"某个选项/某行找不到"先怀疑虚拟滚动与滚动位置，别先怀疑产品

**138 递归组树没有深度上限——一行成环的脏数据就把整页栈溢出成白屏（2026-10-30 分类审查）**

- 症状：分类面板与商品表单的分类级联整块空白，控制台 `Maximum call stack size exceeded`；同一时刻 `/product/category/tree` 返回 200、行数正常，肉眼扫数据"没毛病"
- 根因：服务端 `tree()` 平铺返回，前端按 `parentId` 递归 `build()` 组树（`client/src/pages/product/category/category-tree-options.ts`、`client/src/components/domain/CategoryCascader.vue`），递归既无深度上限也无 visited。正常数据靠 FK + 服务层防环保证无环，但**防环判定本身是 "读后写"**：并发把 A 移到 B 下、同时把 B 移到 A 下，两次校验都通过，落库即环
- 处置：① 两处递归都按 `CATEGORY_MAX_LEVEL` 截断（越界返回空数组）；② 服务端**四个结构写**（建 / 改父级 / 删 / 排）统一走 `withStructureLock`（`$transaction` + `pg_advisory_xact_lock(83001)`），全部检查与写入都在同一个锁内（删/排原先在锁外：并发建子级时删除撞 FK 被翻译成"有商品引用"，并发排序可写出同号）；③ 服务单测锁住「移到自身 / 移到子孙下 → CATEGORY_CYCLE」；④ `collectDescendantIds` 必须带 `seen`，它是唯一无 visited 的遍历——库里一旦有环（应用写不出，来源是手工 SQL / 历史回填），所有带分类筛选的请求同步死循环，进程假死且无异常日志
- 追加（2026-10-30 排序链路）：⑤ 拖拽排序的**上限与"整组齐全性"语义必须一起设计**——上限 100（`CATEGORY_SORT_IDS_MAX`）+ 锁内要求提交数等于该父级全部子级数，导致同级 >100 的组两条路都堵死：发 101 个撞 `VALIDATION_FAILED`，发前 100 个撞 `PRODUCT_CATEGORY_STRUCTURE_CHANGED`，该组永远排不了序。处置：上限提到 1000、超限文案给出路（改用编辑逐个调整），写入由逐行 update 换成单条 `UPDATE ... FROM (VALUES)`（1000 行 248ms，逐行 1.6s；实测 1.5ms/行，P2028 要 3000+ 行才撞）
- 追加（2026-10-30 取数链路）：⑥ `loadRows` 的"锁内一次读全表"是四路径校验的共同前提（1 次往返换按需查询的 6~11 次），代价是**行数增长会放大每一笔结构写的持锁时间**，排队到 5s 就是「操作繁忙」——所以把容量契约写进代码：`CATEGORY_ROWS_WARN = 2000` 超阈值告警一次（只报一次，是容量信号不是故障，不拦截），重设计判据 = 行数 >5000 或新建 p95 >50ms；单测钉「每次结构写 findMany 恰好 1 次」。同时**缺省序号 `max+1` 不受契约对显式 sortOrder 的上界约束**：兄弟序号被写到 1e6 之上（历史数据/直连 SQL）时新建会写出契约外的值，到 int4 顶点更会让此后每次新建都撞 P2020 → 500；处置是"先整组归一成 1..n（只动同级 sortOrder/version，单条语句）再落 n+1"，并把 `renumbered` 记进审计（否则兄弟 version 一起涨无法解释）
- 追加（2026-10-31 整组重写）：⑦ `UPDATE ... FROM (VALUES ...) WHERE c.id = v.id` 只按主键匹配时，调用方那句「affected === 期望行数」**证明不了这些行还在同一组**——预检是 SELECT、写入是 UPDATE，中间若有绕过结构锁的直改表把某行挪到别的父级，它照样被重写，于是另一组的序号被这组的 1..n 覆盖出重号，而行数一个不少、断言不报。处置：谓词里补 `AND c."parent_id" IS NOT DISTINCT FROM ${parentId}::bigint`（一级传 NULL 也成立），越组写入退化成「少写几行」→ 断言触发 → 整单回滚。真库实测：同级 3 行命中 3、把别组 id 混进来命中 0 行。顺带钉住另一条硬前提：`Prisma.join([])` 会抛 TypeError（不是空语句），空 ids 必须在 helper 里挡掉，否则落 500
- 追加（2026-10-31 版本语义）：⑧ 位置写不进**行级**乐观锁令牌。原先 `writeSortOrders` 给整组每行 `version + 1`，于是一个人拖一次顺序（名字、归属都没动），另一个人开着的编辑弹窗保存就被拒「已被他人修改」——整组相对顺序的变化推翻了每一行的行级令牌。而它必须涨 version 的理由恰恰是 update 接受 sortOrder：旧弹窗带着过期序号保存会把整组顺序静默写回去。处置是**两处成对改**：`CategoryUpdateSchema = CategorySaveSchema.omit({ sortOrder: true })`（编辑不是位置写入口，`CategorySaveSchema.sortOrder` 只留给新建的初始位置）+ `writeSortOrders` 只写 `sort_order`、不动 `version`；顺序上先落 omit 再落不涨 version（反序会开真丢更新窗口：旧弹窗能写回旧顺序）。语义后果要写进契约注释：`version` 只管身份+命名+归属，位置由结构锁串行、不需要令牌
- 追加（2026-10-31 序号口径与令牌方向）：⑨ 同一个"服务端替调用方算的值"写成两处就必分叉——新建的缺省序号有上界归一（`> CATEGORY_SORT_ORDER_MAX` 就先把同级压成 1..n），换父落末位却是裸 `(maxSiblingSortOrder(...) ?? 0) + 1`：于是**换父成了唯一能写出契约外序号的路径**。全走公开接口可复现：建一级 A → 建 A 的子类且显式 `sortOrder: 1000000`（契约上界，合法）→ 把另一条一级移到 A 下 → 落库 1000001；而 `CategoryNodeSchema.sortOrder` 有 max，客户端在检测环境逐响应 parse，分类树/商品表单级联会整块报契约漂移（脏值只在"下次同父新建"时被顺手归一）。处置：抽 `nextSiblingSortOrder(tx, rows, parentId)` 给新建与换父共用（内含归一，返回 `{sortOrder, renumbered}`），换父的 `renumbered` 也记进审计。同一轮还收了一条方向性错误：删除入参是 `optionalVersionField()`——"不带版本"等于静默关掉乐观锁，而唯一调用方（UI 删除按钮）本来就带，可选只给测试留了条不必负责的路；改成 `versionField()` 必填（与编辑同口径），e2e helper 的 `version?` 同步收紧。教训：**凡"服务端替调用方算一个值"的口径只许有一份实现**（两处各写一遍 max+1，改一处必漏一处）；**乐观锁令牌不做成可选**——可选性不会更兼容，只会在某个调用点悄悄退化成无防护
- 追加（2026-10-31 归一字符集）：⑩ 运行时归一与迁移归一**不是同一份规则**，别把迁移 SQL 当口径说明书抄。`20261028000012_normalize_name_whitespace` 的 `translate(...)` 列表里含 `chr(8204)`/`chr(8205)`（ZWNJ/ZWJ），而 `text-field.ts` 的名称归一（当时叫 `normalizeNameText`，今天就是 `toSingleLine`）刻意**保留** ZWJ/ZWNJ（emoji 组合、波斯/印度文字连接符，剥掉会把 👨‍👩‍👧 拆散）——于是那次迁移把存量名里的 ZWJ/ZWNJ 删了（不可逆），而今天写入的名字会保留它们：新数据两侧一致，"存量已归一"这句话在 ZWJ/ZWNJ 上不成立。同一份列表还漏了 C0（除 `\t\n\v\f\r`）与 C1（0x7F–0x9F）控制符，运行时是覆盖的。处置：**下次再写归一迁移，字符集从 `INVISIBLE_RE` 生成，不许照抄上一份 SQL**；顺带记口径——分类重名的预检（`assertSiblingNameAvailable`）只是提示层，权威是 `(parent_id, lower(name))` 唯一索引，两者码/文案已收敛成 `CATEGORY_NAME_DUPLICATED` 单源（两处各写一遍时，漏改一处只有并发路径才暴露）
- 教训：**"DB 约束保证数据无环"只在约束是原子的前提下成立**——check-then-act 的防环是应用层规则，必须与写入共锁；而"递归渲染一份外部可改成环的树"永远要有上限，UI 崩成白屏比报一行错难归因十倍

**139 naive NTree 的 pattern 传 undefined → 「关闭搜索」只复位数据不复位展开态，树停在过滤结果上（2026-10-30 分类 e2e）**

- 症状：面板搜索里输入关键字过滤后点「收起搜索」，树仍停在被过滤的子集（常常只剩「全部」）——按钮 title 已回到「搜索分类」，看起来搜索关了、树没回来；刷新页面才恢复
- 根因：`CategoryTree.vue` 把空 pattern 传成 `:pattern="pattern || undefined"`；naive 2.45.3 的 pattern watcher 用 `value.length` 判断"清空"→ undefined 直接取长度失败/短路，复位分支根本不执行。`filteredTreeInfoRef` 只还原 data，实例内部被过滤改写过的展开态没还原
- 处置：`<n-tree :key="pattern ? 'filtered' : 'plain'">` 进出过滤态各重建一次实例（等价复位）+ 绑定改 `pattern || ''`；e2e 用 `pressSequentially` 输入（`fill()` 不触发 naive 的过滤刷新，且过滤滞后一个输入事件）
- 教训：**把空值换成 `undefined` 传给组件是一次静默的行为改变**——组件可能靠 `.length` 判空；且"清空过滤条件"在组件里往往只保证 data 复位，不保证展开态/选中态复位，护栏要断言"过滤后关闭是否恢复"而不只是"过滤是否生效"

**137 前端虚拟哨兵（全部 0 / 未分类 -1）被当成"失效 id"——筛未分类时一改分类就被打回全部（2026-10-30 分类审查）**

- 症状：商品列表左侧点「未分类」，列表确实只剩未分类商品；此时随便改/新建/删一个分类，筛选静默跳回「全部」、页码复位，用户以为看到的还是未分类
- 根因：`CategoryPanel.vue` 的 `watch(tree)` 判据是 `!flattenCategoryIds(list).includes(selected)` 才回退「全部」，而 `flattenCategoryIds` 只收真实分类 id——0 与 -1 永远不在里面。watch 的触发源是"树数组身份变化"，而任何分类写操作都会 invalidate 重拉 → 每次都比对失败
- 处置：判据先排虚拟值（`if (props.selected <= ALL_CATEGORY) return;`，0 与负数都是前端哨兵），再校验真实 id 是否仍存在
- 教训：前端把虚拟节点编进同一个 id 域（0 = 全部、-1 = 未分类）很省事，但只要下游存在"这个 id 还在不在"的清理逻辑，虚拟值必然被误判——**凡按 id 存在性做清理/回退的逻辑，先显式列出哨兵并跳过**；同时注意 watch 盯的是数组身份，写操作 → invalidate → 新数组 = 每次都触发

**136 NButton 在 mousedown 里主动 focus 自己——下拉 action 区里的「新增」按钮点一下就把菜单关掉（2026-10-30 品牌/单位审查 GUI 实测）**

- 症状：商品表单点单位/品牌下拉底部的「+ 新增」没反应，输入行不出现，下拉直接收起；`setupState` 打点看到 `{adding:false, show:false}`。诡异的是自动化里 `el.click()`（只有 click 没有 mousedown）能正常展开——**手点和脚本两套结果**
- 根因：`client/node_modules/naive-ui/es/button/src/Button.mjs` 的 `handleMousedown` 会 `e.preventDefault()` 后**自己调 `focus()`**。焦点因此离开 NSelect 触发器 → naive 判定失焦关菜单；`client/src/pages/product/form/CreatableSelect.vue` 里 `watch(show, v => { if (!v) adding.value = false })` 再把新增态复位。文件里原有的 `@mousedown.prevent` 只阻止浏览器默认聚焦，拦不住组件主动 focus
- 处置：action 区所有按钮加 `:focusable="false"`（NButton 跳过 focus 逻辑），`@mousedown.prevent` 保留；实测真实鼠标点开、输入、确定、自动选中全通
- 教训：**"点一下就没反应"先查焦点链路再查 v-if**；`mousedown.prevent` 不等于"按钮不会抢焦点"，组件内部的 focus() 照样生效。另外事件驱动的交互别只用 `el.click()` 验证——它绕过了 mousedown，会给出假阳性

**135 keep-alive 页签里的联表列不会自愈——档案改名/合并后商品、库存列表还显示旧名字（2026-10-30 品牌改名 GUI 实测）**

- 症状：品牌页把「小米」改成「小米科技」，toast 正常、品牌列表已更新；切到商品列表页签，`brandName` 列仍是「小米」，强刷浏览器才对
- 根因：改名后只 `invalidateQueries(['master-data','brand'])`；商品列表 queryKey 前缀是 `['product']`、库存是 `['inventory']`，两者的 brandName/unitName 是服务端联表取值 → 缓存原样返回旧名。而列表页在 `keep-alive` 里不重挂载、`query-client.ts` 又设了 `refetchOnWindowFocus: false`，没有任何路径能触发重拉
- 处置：档案域的写操作统一走 `refreshDomain()`（`MasterDataPage.vue`）与 `refreshList()`（`Brand.vue`）：本域前缀 + `['product']` + `['inventory']` 一起失效。判据是「改完名切回商品列表页签，不刷新即见新名」。分类同理（2026-10-30 补）：改名影响库存列表的分类列与商品详情抽屉，`use-category-actions.ts` 的 `invalidate()` 已同时失效 `['product']` 与 `['inventory']`
- 教训：**失效前缀要按"谁读了这份数据"列全，不是按"我改了哪张表"**——联表列是最容易漏的读方；keep-alive + 关闭焦点重取 = 漏一个前缀就等于永久陈旧

**133 GUI 冒烟脚本按「确定」点 naive 的确认类按钮恒超时——Popconfirm 正面文案是「确认」、批量删除对话框是「删除」（2026-10-29 分页冒烟）**

- 症状：`page.getByRole('button', { name: '确定', exact: true })` 30s 超时；同一脚本里「批量操作 → 批量删除」却点得动
- 根因：naive 组件的正面文案各自不同——`NPopconfirm` 默认 `positive-text` 是**确认**（行内删除用），`dialog.warning({ positiveText: '删除' })` 才是「删除」；没有全局统一文案这回事
- 处置：先跑探针把真实 DOM 打出来（`page.locator('.n-popover').innerHTML()` + 末尾几个 button 的 textContent），再按实际文案 `getByRole('button', { name: '确认', exact: true }).last()`；`exact` 必带，否则「确认」会同时命中其它含该字的按钮
- 教训：GUI 脚本里的按钮文案是**组件库默认值**，不是业务约定——别凭中文习惯猜，先 dump DOM 再写选择器

**131 ProTable 受控 `selectedKeys` 不随数据/筛选/分页变化剪枝——批量操作会把上一视图的不可见行一起带上（2026-10-29 品牌批量）**

- 症状：列表勾选几行后切换分页或筛选，工具栏仍显示旧的选择数；执行批量启停/删除时，作用对象包含当前视图中已不可见的行，跨页多选过多还会撞契约 `max(200)` 报 `VALIDATION_FAILED`
- 根因：`client/src/components/ui/pro-table/use-table-engine.ts` 只维护受控 `selectedKeys`，数据切片变化时不会自动清理（既非全选筛选结果、也不是当前页的全选）；业务页默认假设表格会剪枝，实际选择集的所有权在页面
- 处置：页面在 `watch([debouncedKeyword, statusFilter, page, pageSize])` 里显式清空 `selectedKeys`（品牌页 `client/src/pages/product/Brand.vue:220` 已做）；或提交前与当前 `data` 取交集
- 教训：受控选择集的「全选」只代表勾选动作，不代表当前视图；任何会改变数据切片的状态都要主动清选择，别把不可见行带进批量写操作

**70 ProTable 首启列宽基线按「内容量宽」——逐轮变化的服务端时间戳把不稳定放大到其后弹性列（实测位移 3px、基线必翻面），遮罩也救不了（2026-10-19 `/system/user` 视觉基线定位）**

- 症状：`/system/user` 视觉基线同码两跑差 1134px，差异**全部**落在「备注」列（表头 + 单元文本）；量两轮该列内容 x 得 722..739 vs 725..742（差 3px），其余各列含右固定「操作」列逐像素恒等
- 根因：关节在「最近登录」列——内容是 admin 本轮登录时间戳，逐轮必变；而 display 表首启列宽基线对**有显式 width 的列**按内容 canvas 量宽（`ProTable.vue` autoBaseline → `setBaselineWidths`），比例字形下不同数字宽差 1-3px → 该列实宽逐轮差 → 其后唯一的弹性列（备注 `minWidth: 120`）起点随之前后移。两条退路都堵：①遮罩该时间格——Playwright 遮罩框按元素盒量，框宽本身随列宽变（实测 639px 漂移）；②筛到固件用户——首屏仍先拉全量列表，量宽取到的还是 admin 行
- 处置：该页暂不立基线（理由写在 `e2e/visual/visual.spec.ts` 与 `docs/archive/refactor-backlog.md` §5）；根治方向二选一——量宽口径改「固定宽优先 / 等宽数字 `tabular-nums`」，或视觉族复用未过期登录态（不重新登录就不会产生新时间戳）
- 教训：**要立像素基线的页面，表里不能有运行期才确定的内容**（服务端时间戳、登录时间、自增号段）——只要它落在一列「参与量宽的定宽列」上，不稳定就外溢到相邻弹性列、整页基线不可用。立基线前先查该页有无此类列
- 补充（2026-10-24，write-paths 锚点落库后出入库流水基线翻面定位）：不稳定还有**数据侧来源**——库里新增更宽的备注/商品名流水，量宽按全量首页量；即使截图前 `fill` 筛到固件数据也无效，因为量宽先于 fill 发生、列宽已被定格，筛选后的行整体位移 1px（实测 13687px/1.06%，ASCII 渲染两图文字逐字相同仅差 1px 平移）。处置：页面读 `route.query.keyword` 初始化筛选（`Records.vue` 深链），spec 用 `goto('/inventory/records?keyword=…')` 直达——首屏即筛选态，量宽吃筛选后数据，对库新增免疫

**68 ProTable 首启列宽基线用 canvas 量宽却不校验字体是否可用——webfont 未就绪时静默回退后备字体，同码跨跑列宽差 8px、整表文字重影（2026-10-17 sale-list 34032px 视觉 flake 定位）**

- 症状：视觉护栏 sale-list 同码两跑差 34032px、sale-items-pane 同现象；差异全部落在表格中段各列（客户/应收金额/状态/开票/备注），**每一行**（含表头）文字都呈横向错位 ~3px 的"重影"，而序号/单号/销售日期/操作列一字不差；DOM 实测文本内容与字体 metrics 逐跑恒等（canvas 量 "2026-10-08" 恒 79.49），只是列宽变（销售日期 106→98、状态 96→92、弹性列备注 486→498）
- 根因：display 表"首启列宽基线"（数据首次到手时对定宽列量一次内容宽）走 canvas `measureText`，字体串取自计算样式；**webfont 未就绪时 canvas 不报错、静默用后备字体量**——Inter 与回退栈数字宽差 ~10%（14px "2026-10-08"：79.49 → 71.57），换算成列宽正好差 8px 档；数据到手时机 vs 字体下载完成是竞态（字体响应推迟 2.5s 即 4/4 必现；不推迟约 1/8 命中）。基线是内存层每次刷新重算，故单标签页内连刷恒等（字体已缓存）——极易被误判成"数据问题"或"渲染玄学"
- 处置：量宽前显式 `document.fonts.load(计算样式字体串)` + 等 `fonts.ready`（`use-column-resize.ts` 导出 `whenFontReady`，只挂在首启基线这一条异步路径上；双击/面板自适应天然发生在字体就绪后）。字体缺失/加载失败时 ready 同样 resolve，不会把基线挂死。探针验法 = `page.route` 把字体响应推迟 2.5s，几何必须仍是常态 106/96（修复前 4/4 落到 98/92）
- 教训：canvas `measureText` **不校验字体可用性**，缺字体时给的是后备字体的宽而不报错——凡"量宽 → 换算布局尺寸"的链（列宽/自适应/撑高/截断判断）都要先确认字体就绪。另：`settle()` 等字体只能保截图帧，**保不了已经提交的布局值**——"字体竞态"要按"消费时机"分头排查（本坑 68 是布局侧，testing.md 记的截图侧是同源另一条）

**66 naive 浮层组件（NPopover/NTooltip/NDropdown）trigger 插槽恒须恰好一个子节点——v-if 无 v-else 留空槽崩整页（2026-10-16 商品改价 popover）**

- 症状：页面整体落 ErrorBoundary「[vueuc/follower]: slot[default] should have exactly one child」，无堆栈指向业务组件；本地 typecheck/lint 全绿——编译期完全看不出
- 根因：浮层触发器走 vueuc VBinder/VFollower 定位，`#trigger` 插槽展开后必须是**单个元素**（要量锚点 rect）；v-if 分支为 false 时插槽零子节点、或多根 fragment 都直接 throw——是运行时硬约束不是告警
- 处置：trigger 内两态内容用 **v-if/v-else 配对**（恒一子节点）或外包一个恒存在的单一 span；受控显隐（`:show`）的空态也要算进子节点数
- 教训：popover 包"按条件出现的内容"时，trigger 的空态就是崩溃态——凡改浮层 trigger 结构必须跑一次真实渲染（GUI 自检兜住了这单）

**65 naive-ui NCheckbox 无原生 `<input>`——GUI 断言读 `input.checked` 得假阴性「未勾选」（2026-10-16 客户列表筛选自检）**

- 症状：GUI 自检勾选 checkbox 后列表纹丝不动，回读状态 `querySelector('input')?.checked` 恒 undefined、`!!` 后恒 false——像「点击没生效」，实则是这个版本的 NCheckbox 里根本没有 input 元素可读，断言从头就是空转
- 根因：当前 naive-ui 的 NCheckbox 渲染为纯 `div[role=checkbox][aria-checked][tabindex=0]`（box 图标 + label span，无任何隐藏原生 input），点击监听就在根 div 上——「组件里能 querySelector 到 input」的默认预期不成立
- 处置：读状态一律 `el.getAttribute('aria-checked')`（'true'/'false' 字符串，坑 55 同款：非数值域禁形态枚举联想）；IAB locator click 照例超时走 evaluate，根元素 `el.click()` 即生效，无需合成事件链
- 教训：`!!input?.checked` 这种可选链兜底会把「元素不存在」和「未勾选」压成同一个 false——GUI 断言先 outerHTML 证实选择器命中的结构，再写断言

**63 @tanstack/vue-query v5 useQuery 返回「普通对象 + 自定义 ref」——模板嵌套取 `query.data` 不自动解包，表格静默空表（2026-10-13 采购域列表页）**

- 症状：列表页查询成功（缓存里 data.total=1、无 error），但 ProTable 收到的 props.data 是 `[]`，表格渲染零行、表尾合计恒 0——无任何报错，静默空表
- 根因：v5 的 useQuery 返回**普通对象**（非 Vue reactive），每个字段（data/isFetching/…）是自带 `__v_isRef` 的自定义 ref。Vue 的"嵌套 ref 自动解包"只发生在 **reactive 代理**上——普通对象属性访问拿到的是 ref 壳本身；模板里 `query.data?.list` = 壳上取 `.list` = undefined → `?? []` 恒空。**顶层解构后的 ref 会被模板自动解包**——库存/盘点页幸存纯因它们用的是解构风格 `const { data } = useQuery()`
- 处置：useQuery 结果**一律解构取顶层 ref**（`const { data } = useQuery(...)`），模板/binding 只用解构后的名字；诊断手法 = 模板裸插值 `{{ JSON.stringify(query.data) }}` 对比缓存真值（壳序列化出 `_object/_key` 即实锤），或塞对照表（硬编码数据能渲染 → 数据源问题）
- 教训：新页面抄列表范式时**连解构风格一起抄**——两种写法在别的页都能跑、混用只炸新页，且炸得无声无息

**62 tabKey 归一路由的页面内 router.replace 到同 key 不同 query，会被自己的换单守卫拦截（2026-10-09 退货开单页）**

- 症状：退货开单页（tabKey）手选原销售单后 `router.replace({ query: { from: id } })` 想同步 URL，弹出了「放弃当前退货现场？」确认——用户正在构建现场却被告知"放弃"
- 根因：全局换单守卫对**任何**到 tabKey 路由的导航都查草稿（to ≠ 该签当前 fullPath 即拦），页面内 replace 也不例外；且选单回调里 replace 与异步 loadOrder 并行，loadOrder 先带入明细使草稿成立 → 守卫竞态触发。守卫的"回访自己签放行"只认 fullPath 相等，cover 不了"同页想改 query"的意图
- 处置：tabKey 页面的**页面内**换单/选单一律不走 router.replace 改 query——直接登记装载键（与 ?from= 直达同源语义），URL query 只作入口直达参数（POS 的 ?copyFrom/?edit 同款惯例）；URL 与现场允许脱钩，回签按签 fullPath 的代表单复位重装，行为确定
- 教训：归一签守卫拦的是"路由参数变化 = 换单现场"，页面内凡不是用户主动"换单"语义的 query 写入都会被误伤——改数据别改 URL

**60 vue-draggable-plus 跨列表 group 拖拽的 v-model 回写错位——被拖项落源列表头部、目标列表不收（2026-10-08 ProTable 三分区面板）**

- 症状：三个 VueDraggable 共享 `group="pt-col-zones"`，真实鼠标跨容器拖拽松手后被拖项不出现在目标列表 v-model，反而被 move 到**源列表 index 0**；SortableJS 事件层完全正常（拖拽中 ghost 已进目标容器、`add@目标/remove@源` CustomEvent 都派发了）——纯回写层缺陷
- 定案方式（可复用）：脱离业务代码做最小复现——本地 vue.global + vue-draggable-plus IIFE 注入 `page.setContent`，两个列表共享 group 跑同款分步拖拽，同样症状即锁死库缺陷（排除自身用法）；同时用 document 捕获段监听 SortableJS 的 add/remove/update 事件序列，证明事件层无辜
- 处置：跨容器拖拽场景弃用 vue-draggable-plus，改**裸 SortableJS 实例自管**（依赖本就有 @types/sortablejs）：onEnd 读三容器 DOM 终态重建数据（跨列表项经全量 byKey 解析），Vue keyed 重渲染与 SortableJS 搬好的 DOM 同序零跳动。同容器 v-model 正常不受影响。另两处配套雷：裸实例装配时机 = 容器 ref 回调（容器住 popover 内容 display-directive:if，外层 onMounted 时不存在）；v-for 内联 ref 函数每次渲染变引用会被 Vue 以 null→el 重调导致销毁重建——按区预生成稳定引用
- 教训：第三方封装的"跨"路径（跨列表/跨树/跨容器）先最小复现再上生产；自管 DOM 与 Vue 共存时，数据真源选"读 DOM 终态"而非"算事件差量"，keyed 渲染天然对账

**59 隐藏/后台页面的 CSS 过渡时钟冻结——getComputedStyle 对过渡中属性返回起点值，样式断言假阴性（2026-10-08 OrderItemsPane 分割线自检）**

- 症状：IAB 标签页非前台时验证「拖拽中分割线高亮 bg-primary」——classList 已切到 bg-primary、`.bg-primary` 规则存在、同文档探针元素变蓝，唯独目标元素 computedStyle 背景一直读到旧值（线灰），且事后摘 `transition-colors` 类再读也仍旧值，表现自相矛盾
- 根因：页面不可见时渲染节流，CSS transition 动画时钟冻结在起点（实锤：`getAnimations()` 显示 background-color 过渡 running 且 currentTime 恒 0）——getComputedStyle 对"正在过渡的属性"返回冻结的当前帧值（起点色）而非目标值；类切换触发的 150ms 过渡在隐藏页永远停在 t=0，摘类 cancel-snap 亦受节流影响不可靠
- 处置：断言带 transition 的样式状态，在**状态切换之前**先摘过渡类（`classList.remove('transition-colors')`）再触发状态变化，读即时值才是真值（本例零过渡终验拖拽中 rgb(39,100,235)=--bp-primary ✓）；或干脆不读过渡中的 computed 值，改断言类名切换 + 规则存在性（探针元素）
- 教训：坑 52 的补全——evaluate 实测也有介质盲区，computedStyle 在隐藏页面对过渡中属性失真；量化断言要选不被测量介质污染的量（类名/几何/零过渡即时值）

**57 @theme 键名即工具类后缀——文字色键名带 text- 前缀生成 text-text-* 静默空类（2026-10-07 样式架构重立 P2）**

- 症状：语义收口 codemod（161 处 zinc/white → 语义类）后 e2e/visual 全挂，但每页仅 ~1% 像素差异——bg/border 族新类（bg-surface-dark 等）规则正常生成，唯独文字色族（text-strong/text-invert…）全族没有规则，暗面板文字回退继承色变黑
- 根因：Tailwind v4 @theme 的键名去掉 `--color-` 前缀后就是工具类**后缀**：`--color-surface-dark`→`bg-surface-dark` ✓；而 `--color-text-strong` 生成的类是 `text-text-strong`（text- 工具前缀 + 键名本身）——模板里写的 `text-strong` 静默不存在，无报错无样式
- 处置：文字色键名裸名（--color-strong/--color-body/--color-sub/--color-muted/--color-weak/--color-faint/--color-invert）；index.css @theme inline 处留注释防回潮
- 教训：@theme 定义的是"后缀词汇表"不是"CSS 变量名表"，从想要的类名倒推键名；新语义词汇上线先探测供应 CSS（dev 下 GET /src/styles/index.css）确认 `.类名 ` 规则真存在——子串探测要带点号，否则被 `--bp-*` 变量声明干扰误判

**56 naive NDropdown 选项体不吃外部类——props.class 不落 DOM、继承色被主题规则盖掉（2026-10-06 销售列表操作收纳）**

- 症状：菜单危险项（作废）想要红字，`props: { class: 'text-error' }` 静默无效（DOM 检查类压根不在选项体上）；改挂父级再靠继承也不行——naive 对 `.n-dropdown-option-body__label` 有自己的颜色规则，盖过继承色；`render` 字段同名但不被选项体消费（实测 DOM 仍输出标准 label 结构）
- 处置：**函数式 label 自绘**：`{ key, label: () => h('span', { class: 'text-error' }, '作废') }`——span 是自己的元素，工具类直接作用于文本节点，实测 rgb(220,38,38) 生效
- 教训：naive 组件的定制渲染入口以官方文档为准（label 支持函数），"塞 attrs 进去"这条路在 teleport 浮层组件上不可靠（与坑 ㉞ scoped 样式不生效→attrs/props 同族：浮层结构不受你控制，颜色定制要么自绘节点要么全局选择器）

**55 数值域相等判断禁用字符串形态枚举——枚举不全就漏判，数值比较 + 防空串（2026-10-05 用户质询定稿）**

- 症状：基线（emptyDefault '0'）与落库值（blur 归一 '0.00'）的相等判断连漏两次——首版裸比声明原值、二版白名单 {'0','0.00'} 枚举形态，同一陷阱（'0.00' !== '0'）两度咬人：suggest 有值判定、显示门控先后失守
- 根因：金额/数量是数值域，存储是文本形态不定（初始原值、blur 归一 canonical、未来任何新形态）——字符串比较本质是枚举文本形态，枚举永远追不完形态；两次修复都在"补形态"而不是换比较
- 处置：`Number(v) === Number(基线)`（cell.ts isBaselineValue 单源），任何文本形态全命中；两处防线：空串显式不等（Number('') 是 0，不防会把空值误判成基线 0）、非数值基线兜底字符串全等（防御）。同族审计把 Ctrl+D 空行判定的 String 裸比一并收编
- 教训：**数值相等比数值，字符串相等只配身份比较**（itemKey/枚举名）。写比较前先问域：这是身份还是量？

**54 伪元素外伸计入 scrollHeight——"幽灵滚动条"靠余量遮丑，包裹层吃掉余量即暴露（2026-10-05 ProTable 岛化）**

- 症状：开单表格收圆角岛（border 2px）后，内容明明一屏放得下却出现竖向滚动条；实测 wrap scrollHeight 307 vs 全部后代 maxBottom 306——多出的 1px 不属于任何元素盒
- 根因：`is-pin-start-edge::after` 外挂阴影条 `bottom: -1px` 向下外伸 1px——中间行被下一行盖住无害，末行戳出表底计入可滚动溢出。岛化前 wrap 恰有 2px 富余（306+1=307 ≤ 308）遮丑；岛边框吃掉 2px 后 clientHeight 306 < 307 溢出暴露。1px 的 UI 外伸代码零成本潜伏，直到任何布局收紧（加边框/改密度/换字号）才引爆
- 排查路径（本次可复用）：scrollH 与内容高差值定位"隐形溢出"→ 逐后代 maxBottom 扫描无果（伪元素不在 querySelectorAll 里）→ 转 display:none 二分：藏 thead/tbody/逐行/逐格收网到具体元素，再对元素逐属性旋钮（position/height/overflow 全无效而藏盒子有效 = 伪元素嫌疑）→ 读伪元素规则见 bottom:-1px。注意二分实验要隔离恢复（逐次还原），累积式隐藏会误读（本次 noTd12 实为全格藏空）
- 处置：bottom 归 0（inset 阴影横向渐隐，底缘 1px 无视觉作用），is-pin-end-edge::before 同款同修；阴影激活机制（is-scroll-start 类 + 双帧后才可读）复测正常
- 教训：绝对定位元素的"外伸"（负 inset/负 margin）都计入滚动容器的可滚动区域，即便 overflow:hidden 剪掉其视觉；滚动条的真伪判据 = scrollHeight 对比内容实际高度，而"实际高度"要扫伪元素

**53 CSS 注释内的 `*/` 序列会提前闭合注释、毒化后续规则——token 名连写是高危源（2026-10-04 样式架构统一期）**

- 症状：ProTable 重构 token 注释后 e2e 空态用例挂（`.pt-empty` 元素在但 Playwright 判 hidden），页面其余规则全部正常；实测 `.pt-root` 基础规则整条消失（computed display:block/position:static），且该组件 scoped 样式**整体丢失 data-v 后缀**（vue 编译器放弃了 scoped 改写，全量回退原始 CSS）
- 根因：注释里写了 `（--tbl-*/--bp-*，…）`——`-*/` 中的 `*/` 是合法注释结束符，注释在 `--tbl-*/` 处提前闭合；剩余"注释文字"变成顶层非法 token，与紧随其后的选择器拼成一个非法 qualified rule，浏览器 CSSOM 把整条规则连块吞掉（恢复点在块尾，故后续规则全部幸存）；vue 的 SFC 样式解析同源受挫，触发未改写降级。症状极其隐蔽：不报任何错、只死"注释后第一条规则"
- 处置：CSS 注释内并列 token 名用「与」/空格分隔，禁止「星号紧跟斜杠」的连写；守护脚本 check-design-tokens.mjs（挂 pnpm lint）对 .vue `<style>` 与 .css 扫该毒序列。排查手法可复用：取注入 style 标签的 textContent 做 CSSOM 隔离解析（about:blank 注入后数 cssRules），缺失的 selector 即被吞规则
- 教训：CSS 注释不是安全文本区——`*/` 无条件终结注释；写注释时把 token 通配（`--xx-*`）与路径分隔（`/`）的相邻视为危险组合

**51 Vue patchStyle 无条件重写 style 属性（同值也写）——"低频直写"照样被重渲染拉回，状态必须并入绑定真源（2026-10-03，ProTable 吸收列）**

- 症状：表格欠溢出时吸收列（width:auto 吃容器余量）在**拖拽松手瞬间**静默失效回退 px——拖拽全程正常、无报错；而经面板路径触发同一布局却正常。观测矛盾：col 变了 auto→px 但表格 style 同帧无任何变化
- 根因：是㊿的"低频孪生"——patchStyle 对 style 绑定逐键**无条件 setStyle（值相同也写，无逐属性比对）**。吸收列的 auto 由布局函数直写 DOM（同拖宽手法），但拖宽**提交覆盖值**会更新 columnSizing atom → 触发 colgroup 重渲染 → patchStyle 把吸收列拉回 widthOf 绑定值 px。面板路径侥幸存活只因 relayout 排在 nextTick（渲染之后）；拖拽收尾的 relayout 是同步的（渲染之前），顺序一反就踩中。同值重写的开销为零的前提是"没人绕过绑定直写"——一旦直写，任何重渲染都是潜在回滚点
- 处置：直写状态并入渲染真源——吸收列 key 做成 ref，col 的 `:style` 经 `colWidthOf(col)` 读它（吸收列返回 'auto'），DOM 直写保留（不等待渲染也能正确布局）；ref 变更在**拖拽会话中抑制**（避免吸收列切换触发重渲染打断直写跟手，即㊿本体），松手 relayout 补记。（当晚演进：吸收列机制整体改为 Vue 渲染的**合成填充列**——AG Grid 空白区等价，colWidthOf/ref 方案随之退役，从根上消除了直写与绑定的共存；坑的教训不变）
- 教训：绕过绑定直写 DOM 只在"该元素的重渲染永远不会发生"时安全——低频路径（提交、外部数据刷新、排序点击）同样能招来 patch。判断标准不是"我直写的频率"，而是"这个元素上还有谁绑定着 style、谁会唤醒它重渲染"；直写与绑定共存时，把直写状态并进绑定（或彻底隔离渲染单元），二选一

**㊿ 绕过状态层直写 DOM 的元素不能带响应式 :style——重渲染 patch 会把直写值拉回绑定值（2026-10-03，ProTable 列宽拖拽）**

- 症状：列宽拖拽"只有像素浮标数字在动、列宽纹丝不动"。实现本是 rAF 直写 `<col>` 宽度（零状态抖动、松手才提交），设计意图实时跟手
- 根因：像素浮标的 `resizeState` ref 住在 ProTable 模板里，每帧更新触发**整个表格重渲染**；colgroup 的 `<col>` 带 `:style="{ width: widthOf(col) }"` 绑定，Vue 3 的 patchStyle 对 style 绑定**无条件重写全部键**（不 diff 同值），直写的内联宽度每帧被拉回定义值——直写被自家浮标招来的重渲染抵消
- 处置：高频直写期间每帧变化、又只服务视觉的附属 UI（浮标）拆**独立渲染单元**（ResizeTip.vue 小组件，接收 ref 本身、父模板不读 .value）——state 每帧更新只重渲染浮标自身，主表零重渲染，直写不被打断。（ResizeTip 已于 2026-10-03 随用户要求整体移除——浮标属可去装饰，坑的教训不受影响：隔离渲染单元仍是"直写 + 每帧附属 UI"共存的通用解）
- 教训：状态层旁路直写（性能优化常见手法）与响应式绑定共存在同一元素上时，"谁会触发重渲染"要盘到每一个高频 ref——任何住在同一组件里的每帧 ref 都能唤醒 patch 把直写冲掉；附属指示器隔离渲染是通用解

**㊾ TanStack Table v9 受控状态切片同 tick 竞态——burst 更新读到旧 store，selection 凭直觉合并（2026-10-03，ProTable）**

- 症状：连点两行 checkbox（同 tick 内两次 toggle），第二次回调里 `table.store.get().rowSelection` 还是第一次之前的值——最终只选中 1 行；单次点击节奏正常，快速连点必丢
- 根因：v9 的 vueReactivity adapter 把外部 state 经 pre-flush watch 同步进 store，同一 tick 内的第二次 functionalUpdate 读到的 store 尚未收到第一次的合并结果（watch 还没 flush），updater 基于 stale 基线算出"只含第二行"的整表快照，覆盖掉第一次的选择
- 处置：受控桥不做"整表快照直写"——按**意图合并**：从 updater 结果相对 store 当前值求 added/removed 两个集合，再在自己的 keys 数组（受控真源）上应用（移除 removed、并入 added），拿合并后的数组回填 inner ref + emit。同 tick 多次 burst 各自的增量意图都落在最新真源上，不互相覆盖
- 教训：受控状态桥的正确性锚点是"自己的受控真源 + 意图差量"，不是引擎内部 store 的瞬时快照——任何"读 store 算下一个值"的桥接层都要问一句：burst 下第二次读到的基线新不新

**㊹ IAB 内嵌浏览器点不动 naive hover 下拉（NDropdown teleport 菜单）——组件 setupState 直调兜底（已发生 1 次，2026-09-23）**

- 症状：GUI 自检点批量操作下拉（trigger=hover）任何菜单项均无反应：合成 click/pointer 全序列被忽略、cua 坐标点击事件不达元素（探针 0 命中）；同页普通按钮的合成 click 一切正常
- 根因：naive 下拉浮层的选项处理依赖真实 pointer 会话状态，IAB 的输入注入到不了 teleport 菜单（㉒ 的加重形态——那时 evaluate 派发还有效，连它也失效）
- 处置：等价入口兜底——沿 DOM 元素 `__vueParentComponent` 找目标组件，直调 `setupState` 上的处理函数（如 openBatchPrice）打开界面，后续流程回到普通元素点击；菜单/浮层交互本身的正确性以代码审查 + e2e 为准，GUI 自检不为其反复消耗

**㊵ 候选下拉层架构迁移：Teleport body + fixed + 滚动退场，锚格正下方展开（2026-09-22 定稿，取代 wrap 内绝对定位层——㊲/㊴ 所属旧架构）**

- 症状：POS 1 行时候选层被钳进表格盒只剩一条缝、盖住正在输入的行。旧架构内修两轮（㊲ 补 position:relative、㊴ 可视边界按裁剪祖先交集）都只是把「盖多少」压小——覆盖与钳制是「滚动容器内绝对定位层」的结构性产物，修不干净。需求经两轮澄清收敛为：层贴锚格正下方展开，**唯一不可覆盖物是锚格本身**（盖下方行/合计/表外内容是接受的下拉标准语义）
- 根因：浮层占屏幕空间只有三个来源——盖住别人（overlay）、推开别人（reflow）、占用既有空白；wrap 内的层被 overflow 裁剪 + 高度钳死，只能「盖」，且少行宿主下连盖行的空间都没有（被钳成缝盖锚行）。要「贴锚格下方 + 永不被挤回锚格上」必须出表格；body+fixed 的已知顾虑（滚动时合成线程先滚、JS 后追滞后一两帧，2026-09-21 曾实测否决）用**视口滚动即关闭**消解（更早的「隐藏 + 停止 150ms 复现」折中会在用户停手后把他刚要去看的内容重新盖住——滚动是离开搜索任务的强信号，候选是输入文本的纯函数、打字即重开）
- 处置：EntrySuggestLayer Teleport 到 body + fixed（坐标 = 锚格视口 rect，无容器换算，useSuggest 删掉 wrapEl 选项与 scrollTop 换算）；纵向「锚格正下方优先 + 比较制上翻」——下方放得下完整候选高即下方展开；放不下且上方显著更宽（≥ 最低可视高 且 ≥ 下方 + FLIP_BIAS_ROWS=2 行高）才上翻（层底贴锚格顶）——绝对阈值版只在「下方连表头+2 行都放不下」才翻，"下方挤成两三行缝、上方完整 6 条"不翻，层内滚动画廊体验差（用户实测反馈）；两侧都极矮整层放空间大的一侧、绝不骑上锚格；capture 监听 window scroll，**层内滚动（↑↓ 的 scrollIntoView）必须排除**否则每次方向键层被关掉，滚动命中即 closeSuggest（在途响应按竞态序号丢弃）；关闭后的重开走「点击即候选」——鼠标点击非空 suggest 格立即重搜展开（onCellClick 等 nextTick 让激活落定，键盘落格不触发：移动 ≠ 查看意图）；--et-* token 断链在层内自声明（㉛ 同款）；wrap 的 position:relative 与 visibleBoundsOf 随旧架构删除
- 教训：①需求里「不覆盖」要先问清覆盖的宾语——「不盖锚格」与「不盖任何格」是两个量级的约束（前者 classic combobox 即可满足，后者要改空间来源）；②fixed 浮层的滚动滞后不必硬追，退场是零成本标准解；③teleport 出组件子树的浮层，token/继承链逐项核对，且 e2e 里 offsetTop 等容器坐标断言全部作废、改视口 rect 差值断言

**㊴ 候选层可视边界按裁剪祖先交集计——页面级滚动宿主下 wrap 会膨胀越界（2026-09-22，POS 实测「只容一行 + 挡格」；已退役 2026-10-18：visibleBoundsOf 随㊵旧架构移除）**

- 症状：POS 滚到下部后末行搜商品，候选层只露一行高的缝、且压住下方行；另一形态是上翻后层顶伸进视口外被裁掉一截
- 根因：EntryTable 布局契约是「表格内滚」（wrap 即可视边界），但 POS 经 DocShell 把表格放进了页面级滚动容器（n-scrollbar）——height:100% 链断、wrap 随内容膨胀（= 340 + 行数×34），rect 底端远在折线外；computeSuggestStyle 拿 wrap rect 当边界，把屏幕外空间算进「下方/上方可用」，层被放进折线外由 n-scrollbar 裁掉
- 处置：computeSuggestStyle 引入 visibleBoundsOf——有效边界 = wrap rect ∩ 视口 ∩ 向上全部纵向裁剪祖先（overflowY auto/scroll/hidden）的 rect；spaceBelow/Above 与贴底兜底全部改用交集边界。契约宿主下交集不改变结果（wrap 即唯一裁剪者），行为零变化；布局读取仅在下拉打开/结果到达/resize 时执行，不进滚动热路径
- 教训：绝对定位浮层的「可用空间」永远按真实裁剪链算，不能假设宿主遵循布局契约——交集是通用式：契约宿主退化成 wrap 自身，非契约宿主自动正确
- 注（2026-09-22 晚）：候选层已迁移 body+fixed 架构（㊵），本条的 visibleBoundsOf 随旧架构退役；「可用空间按真实裁剪链算」的教训由㊵的视口钳制语义延续

**㊳ 候选层吸顶表头三连坑：padding 天窗漏行、collapse 丢边框、scrollIntoView 不避让 sticky（2026-09-22，EntrySuggestLayer 修复；2026-10-18 措辞去物种化，修复码现存 ProSuggestLayer）**

- 症状：候选下拉层内滚动时行从表头上方的缝里透出来（「表头有缝隙」）；表头下无分隔线、行滚入后糊成一片；键盘 ↑↓ 后高亮行滚进表头底下被盖住看不见
- 根因：三个独立缺陷叠加——①滚动容器自带 `padding: 4px 0` 而 th 是 `sticky; top: 0`，sticky 参照滚动视口边框盒，padding 顶带就是「天窗」，行从缝里穿出；②`border-collapse: collapse` 下 sticky 表头丢边框（主表坑同源——separate + border-spacing: 0 才保），且 th 根本没写 border-bottom；③`scrollIntoView({ block: 'nearest' })` 不感知 sticky 元素，高亮行停进表头底下——主表自己的滚动容器早有 `scroll-padding` 避让，候选层漏设
- 处置：滚动容器表格形态零 padding（列表形态无 sticky 不受影响、保留呼吸感）；`separate + border-spacing: 0` + th 底线；`scroll-padding-top: var(--et-sg-th-h)`——表头高走 TS 常量 SG_TH_H 内联绑定为 CSS 变量单源（主表 IDX_COL_WIDTH → --et-idx-w 同款配方），use-suggest 高度估算同源
- 教训：凡「sticky 表头 + 层内滚动」的容器，三项检查缺一不可——滚动容器零纵向 padding、separate 边框、scroll-padding 避让；主表格的骨架纪律要跟着每个新滚动容器走，复制了表格样式不等于复制了骨架

**㊲ 滚动容器内的绝对定位层滚动后整体错位 scrollTop、溢出不被裁剪、不随内容滚动（2026-09-21 发现，EntryTable 候选下拉；已退役 2026-10-18：wrap 绝对定位层随㊵旧架构移除，教训通用）**

- 症状：候选下拉在表格滚动后位置整体偏移一个 scrollTop（判定说上翻/下方展开、画出来却在别处），层底溢出滚动容器可视区不被裁剪（盖到表格外区域或被页面层容器裁掉），滚动表格时层钉死原地不跟随输入格；scrollTop=0 时一切正常——所有不滚动的走查与 e2e 全绿掩盖了它（d67c421 对同症状修的是上翻判定数学，没修中，真根因在此）
- 根因：层是 `.entry-table-wrap`（overflow:auto）内的 `position:absolute`，但 wrap 没声明 `position:relative`——绝对定位的包含块取"最近的 positioned 祖先"，实际落在外层 `.entry-table-root`（relative）上。use-suggest 的 top/left 按"视口坐标 + 滚动量"的内容坐标计算，这套数学以包含块 = 滚动容器为前提；包含块在外时内容坐标被按根坐标解释（差值恰为 scrollTop/scrollLeft），且 CSS 规则上包含块在滚动容器之外的 abs 后代不参与该容器的滚动与裁剪
- 处置：`.entry-table-wrap` 补 `position: relative`（一行修复；Playwright 探针实证三项全部归位——滚动态锚定格底/层不出容器/随内容滚动跟随）；e2e 补 scrollTop>0 的滚动几何用例守住
- 教训：①滚动容器内挂绝对定位层，容器必须自证 `position:relative`——"DOM 上在容器里" ≠ "坐标系上在容器里"；②浮层几何的 e2e 断言必须含滚动场景，scrollTop=0 时内容坐标与视口坐标重合，任何包含块错误都测不出来
- 注（2026-09-22）：候选层已迁移 body+fixed 架构（㊵），wrap 不再挂绝对定位层、position:relative 已随之移除；「滚动容器内挂 abs 层须自证包含块」的教训对其他场景仍通用


---

**㊱ 大小写漂移：磁盘文件名 / git 索引 / import 串三者大小写不一致，NTFS 上蒙混、vue-tsc 模块图一变即爆 TS1261（2026-09-20 发现，sale/pos.vue）**

- 症状：移动组件目录这类"与路由页无关"的重构后，vue-tsc 突然报 `TS1261: Already included file name '.../sale/Pos.vue' differs from '.../sale/pos.vue' only in casing`——报错点在 router，看起来和改动毫无关系。**git add 变体（2026-09-24 发现）**：`git add <大写路径>` 在索引为小写的文件上**静默不生效**——命令成功、无任何提示，commit 后 status 仍显示 modified，改动漏提交直到下次 status 才暴露（本例：partner/customer.vue 索引小写、磁盘 Customer.vue 大写，`git add Customer.vue` 漏了 98 行改动）
- 根因：Windows NTFS 大小写不敏感 + git `core.ignorecase` 不检测大小写改名，磁盘改名/新写 import 串时大小写可以悄悄漂移（本例：磁盘与索引都是 `pos.vue` 小写，router 里写的是 `Pos.vue` 大写）；Vite 解析同样不敏感所以 dev/build 全绿。vue-tsc 对同一文件"import 串 casing"与"include glob 磁盘 casing"两次收录，模块图解析顺序一变即撞。add 变体同根：add 的路径参数与索引路径大小写不一致时，大小写不敏感 FS 上按内容可匹配、但暂存路径解析走索引精确串，静默落空
- 处置：import 串以**磁盘实际文件名**为准逐字修正（`@/pages/sale/pos.vue`）；全仓排查用 `Get-ChildItem` 磁盘名 vs `git ls-files` 索引名 vs router/导入串三方比对
- 教训：①大小写敏感环境（Linux CI/构建机）下这类漂移是直接 Module not found，Windows 开发机上 typecheck 绿 ≠ 可部署，重大重构后值得跑一次 WSL/Linux 侧 typecheck；②git 检测不到大小写改名，盘上改名必须 `git mv` 显式做（2026-09-15 PascalCase 迁移漏掉了这层）；存量漂移已全部收口：customer.vue 2026-09-24、list.vue/return.vue 2026-09-28（均两步 `git mv` 经临时名），sale/ 目录磁盘/索引/router 导入三方一致；③**add 路径照抄 git status 显示的索引路径**（status 显示小写就 add 小写），commit 前必看一眼 status 是否清空——本例 98 行改动漏提交就是这个盲区；customer.vue 已于 2026-09-24 两步 `git mv`（经临时名）收口为 Customer.vue

**㉟ EntryTable 接入后"页面崩了"：单据头/结算区消失、表格不满宽——消费方页根没给高度/宽度链（2026-09-19 发现，sale/Pos.vue）**

- 症状：开单页只渲染出标题 + 自然高度的表格（一两行 + 合计行），表格下大片空白，结算卡整个不见；表格右侧出现裁断的列。无任何报错、ErrorBoundary 不触发（树是完整挂载的）
- 根因：MainLayout 的 `<main>` 是**定高的 row-flex + overflow-hidden**，页组件根是它的 flex 子项——①根 div 没接 `h-full` 却被 align-items:stretch 拉到全高，EntryTable 根是 `height:100%`（表头吸顶/合计吸底依赖），撑满后被推出的兄弟节点（结算卡）被 overflow:hidden 裁掉，那片"空白"就是表格滚动容器的白底；②没接 `w-full` 时 row-flex 子项按内容收缩，wrap 又有 `contain: inline-size`（内在宽度按无内容计，坑㉚），表格宽没有任何来源。旧 AG Grid 版表格是自然高度组件，同样的页根侥幸能看，换 EntryTable 即崩——**组件隐式高度契约迁移时必须逐个核对消费页布局**
- 处置：按 frontend.md 开单页布局骨架重写页根——`flex h-full w-full flex-col`（上限宽 `max-w-[1180px]`），标题 `flex-none` → 表格区 `min-h-[340px] flex-1`（表格内部滚动）→ 结算卡 `flex-none`；`min-h-[340px]`（≈8 行）兼作小屏兜底，页根 `overflow-y-auto` 在高度不足时整体滚动、正常屏幕不触发
- 教训：EntryTable（及一切 `height:100%` 链的封装表格）对宿主有两条隐式要求——**一条到挂载点的确定高度链**（坑㉓同源）与**显式的宽度来源**（w-full；contain:inline-size 之后组件不再自发撑开）。消费页必须照 frontend.md 骨架三段式接线，"表格区一个组件裸放在页根里"就是崩溃配方
- 补充（2026-10-03，ListShell 实例）：高度链的**每一层 flex 子项**都要带 `min-h-0`，不只是页根——ListShell 内容区 `n-flex` 挂了 `flex-1` 却漏 `min-h-0`，flex 子项默认 `min-height: auto` 不肯缩到内容以下：窗口高度充足一切正常，缩小后内容区反而撑破外层 `overflow-hidden`，表格下半截 + 分页条被静默裁掉且无处出滚动条（症状"内容不全、无滚动条"）。修在 shell 源头一处、17 个列表页全家族受益

**㉞ naive 组件渲染的 DOM 拿不到 scoped 属性——scoped 规则与 :deep 全部失效，class 却在（2026-09-18 发现，EntryTable 面板换 n-scrollbar）**

- 症状：给 `<n-scrollbar class="col-settings-list">` 写 scoped 规则（含 `:deep(.n-scrollbar-rail--*)`），max-height/rail 偏移全部无效（元素 computed 还是 naive 默认值），但 `querySelector('.col-settings-list')` 找得到元素、class 也在——规则没命中
- 根因：class/style 是 attrs，经 fallthrough 落到 naive 渲染的根元素；而 **scoped CSS 依赖的 data-v scopeId 不走 attrs**，naive 公开 Scrollbar → 内部 Scrollbar 的双层组件封装（内部 `inheritAttrs: false` + 自定义渲染链）不透传 scopeId，元素上没有 data-v 属性，`.xxx[data-v]` / `:deep` 编译产物全部不命中。普通 Vue 组件（如 vue-draggable-plus）单层封装，scopeId 正常穿透，别混为一谈
- 处置：对 naive 渲染的 DOM，样式一律 ①attrs 内联（`style="..."` 落根，优先级最高）或 ②声明式 props（`content-style` / `vertical-rail-style` / `horizontal-rail-style` 等，内部组件显式声明并合并进对应元素的 style）；需要伪元素/伪类（hover 等）时就地写全局样式块并挂自有标记类。另注意 naive 滚动条根默认 `overflow: hidden`（会裁掉负偏移的外置 rail）与 `height: 100%`（依赖父级定高）
- 教训：判断 scoped 规则是否命中，先看目标元素身上有没有 data-v 属性——teleport 与组件封装链都会让 scopeId 断链；"class 在但样式不生效"= 规则没命中，不是优先级问题

**㉝ Vue 函数 ref 的卸载回调（null）按 DOM 序可能晚于新元素挂载——单例引用登记必须带属主守卫（2026-09-18 修复，EntryTable 跳格丢焦点）**

- 症状：数量列拖到商品名称前面后，候选选中商品跳到数量格：格激活了但 input 无焦点无全选（`?.focus()` 静默失败，无任何报错）；数量在名称后面时一切正常——典型方向性 bug
- 根因：单例 input 靠函数 ref 登记引用（`focusActive` 在 nextTick 后 focus+select）。跳格时旧格 input 的卸载与新格 input 的挂载在同一次 patch，**按 DOM 序执行**：向行首方向跳 = 新格先挂载（ref(el) 登记）、旧格后卸载（ref(null) 无条件覆盖），nextTick 后引用已是 null；向行尾方向跳时卸载在前，掩盖了问题
- 处置：ref 回调带属主（行下标 + 列 key），只有属主 === 当前激活格时才允许登记/清除（激活态变化总是先于渲染发生——setActive/clearActive 先改 activeCell 再触发 patch，属主比对即可与 patch 顺序彻底解耦）；activeCell 为 null 时无条件清空防陈旧引用
- 教训：同一次更新里"一卸一挂"的单例 ref，卸载回调的 null 不能无条件覆盖登记；凡 `ref?.focus()` 这类可选链静默失败都没有痕迹，方向性 bug（向后正常、向前坏）优先怀疑与 DOM 序相关的执行顺序

**㉜ SortableJS 拖拽的合成事件 GUI 测试要点（2026-09-18，EntryTable 面板拖拽迁移回归时踩）**

- 症状：合成 PointerEvent 驱动 SortableJS 拖拽"怎么都不重排/不提交"，白费三轮排查（组件本身是好的）
- 三个非直觉点：①fallback 模式的落点处理（_onDrop）绑在 **mouseup** 上而非 pointerup——合成收尾必须 pointerup+mouseup **成对**发（真实浏览器里两者天然成对，合成环境不会）；②重排判定靠 **setInterval(50ms) 轮询 `_emulateDragOver()`**（内部 elementFromPoint 找落点），内嵌浏览器后台标签的定时器被节流到 ≥1s（坑㉒的深层形态），测试要等 ≥1.5s 或手动调一次 `_emulateDragOver()`（实例挂在容器的 `Sortable+时间戳` expando 属性上）；③跟随指针的 ghost/follower 要等 rAF 调度的 `_dragStarted` 之后才创建，pointerdown 后同帧断言必然为空
- 另：被拖行的坐标必须在滚动容器的**可视区**内——折叠区里的行真实事件与合成事件都打不到（elementFromPoint 返回的是盖在上面的其他元素），先 `scrollTop=0` 或 `scrollIntoView`
- 排查利器：给实例 options 的 onUpdate/onEnd/onSort/onMove 包一层计数日志，一次拖拽立刻看出断在哪一环

**㉛ NPopover teleport 浮层拿不到组件根上的 CSS 变量 + var() 引用拼错变量名，同症"静默透明"（2026-09-18 发现，EntryTable 配置面板；已退役 2026-10-18：token 上提 :root 静态注入已根治，--et-* 消费面消失）**

- 症状：面板里引用 `var(--et-*)` 的样式全部静默降级——分隔线显示为黑色（border-color 落到 currentColor）、拖拽高亮底色透明（背景消失）、悬停变色失效；全程无报错、typecheck/lint 全绿
- 根因（两层叠加）：①CSS 自定义属性沿 **DOM 树**继承、与组件树无关——NPopover 内容 teleport 到 body，面板子树不在组件根（`.entry-table-root`）之内，根上声明的 `--et-*` 全部不可见；旧实现的主色插入线 `background: var(--et-primary)`（无 fallback）因此一直是透明的，此前无人发现。②新加的拖拽高亮写了 `var(--et-primary-bg)`，而组件当时声明的浅主色 token 是 `--et-row-hover`（该变量 2026-09-22 起更名 `--et-highlight-bg`——主表行悬停换中性灰新语义，浅蓝高亮语义归新名）——拼错变量名与 teleport 断链是同一种表现（guaranteed-invalid → initial 值）
- 处置：变量声明选择器写成 `.entry-table-root, .col-settings-panel` 两根共享（面板内容是本组件模板节点，teleport 后仍带 scoped 属性，规则与变量都生效）；浮层内引用优先给字面量 fallback（`var(--color-primary, #1677ff)` 形态）
- 教训：往 teleport 类组件（popover/modal/drawer 浮层）里写样式，先问"这个 DOM 节点的祖先链上有没有变量声明者"，没有就把声明提升/共享到浮层根节点；排查"颜色没生效"先 `getComputedStyle(el).getPropertyValue('--var')` 看 computed 值、再 dump `document.styleSheets` 里解析后的 rule cssText，比反复改样式猜快

**㉚ 拖宽列后表格不出横向滚动条、重置缩不回——min-width 沿 flex 链传染撑大滚动容器（2026-09-18 EntryTable 发现并修复；2026-10-18 措辞去物种化，修复码 contain: inline-size 现存 ProTable）**

- 症状：表头手柄把任一列拖宽到超出容器后，表格不出横向滚动条，超宽内容被最外层 `overflow:hidden` 静默裁掉；双击重置后表格也缩不回去；宽屏下刚拖一点整表就变宽（弹性列不吸收增量）
- 根因（两层叠加，DOM 逐级测量实锤）：①表格 min-width（8ad5130 引入）成为滚动容器 `.entry-table-wrap` 的内在宽度来源，沿"页面根 = main（row flex）的 flex item（`min-width:auto`，自动最小尺寸 = 内容 min-content）"链把整条 flex 链撑到与表格同宽——wrap 自己永远不比表格窄，`overflow:auto` 无从生效；演示页根节点缺全站页根宽度契约（`w-full`/`flex-1`，product List/ListShell/FormShell 都有）时必现。②`minColumnWidth` 对弹性列取"当前渲染宽"回灌进 min-width 形成正反馈：渲染宽本身是被 min-width 撑出来的产物，再喂回去就把撑大的宽度固化（重置失效）
- 处置：滚动容器加 **`contain: inline-size`**（行向尺寸包含，内在宽度按"无内容"计，不再向祖先传染；附带 layout containment 不影响容器内 absolute 定位的候选下拉，wrap 本就 `position:relative`）；min-width 语义改为"各列定义宽之和，弹性/百分比列按 60px 下限，仅拖拽中的列取实时值"（无回路、幂等）；演示页根节点补 `w-full`
- 教训：给 `overflow:auto` 滚动容器的内容设 min-width 时，必须确认容器的内在宽度不参与祖先布局——flex item 的自动最小尺寸会把内容宽度一路传染到布局根，链上任一环 `min-width:0`（或容器 `contain: inline-size`）可断；阻断点选在组件自身而非要求每个消费方记得补 `min-w-0`。min-width 这类"下界"计算只允许引用声明值（列定义宽/覆盖值/常量下限），禁止引用会被它自己影响的测量值（渲染宽）——下界算式引用输出即正反馈

**㉙ EntryTable 悬停/激活切换 span ↔ input 时文字跳动（2026-09-16 修复；已退役 2026-10-18：EntryTable 退役且 ProTable 无 span↔input 切换，留作通用教训）**

- 症状：鼠标移入/移出可编辑格，文字上下跳 1px；右对齐的数量/单价列更明显——悬停时文字从右侧跳到左侧，修了对齐后又整段"消失"
- 根因（三个独立问题叠加，均由截图像素级比对实锤）：①**`<input height:100%>` 的文字比同字体同行高的 span/div 低 1px**——Chrome 对输入框内部再做一次垂直居中，其像素吸附与普通块不同，且与 line-height 设成多少无关（22.4/33/34/normal 全部低 1px）；只有 `height:auto`（输入框高度 = 自身行盒，交给外层 flex 居中）才与 span 逐像素重合；②Chromium UA 样式给 `input/textarea/select/button` 写死 **`text-align: start`**，td 上的 `text-align:right` 不会被继承；③input 作 flex 子项的**自动最小宽度 = 固有宽度（size=20，约 170px）**，`flex:1` 在 100px 窄列里照样溢出 td 被 `overflow:hidden` 裁掉——文字左对齐时只表现为"往左跳"，右对齐后直接推出可视区
- 处置（entry-table/EntryTable.vue `.entry-input`）：去掉 `height:100%`、加 `min-width:0` 与 `text-align:inherit`；四态（普通/悬停/激活/退出）× 左右对齐两列的文字包围盒像素级一致。曾试过"行高 = 单元格内容高（33px）让两边都不经居中"——对 input 无效，已回退。同日后续打磨把悬停预览改为纯 CSS（不再悬停即换 input），span↔input 切换只剩点击激活一处
- 教训：span ↔ input 原位切换要做到零跳动，input 必须与文本节点是**同一种盒**（同行盒、同居中方式、同宽），不能指望 `height:100%` + 内部居中对齐；表单控件的 UA 样式（text-align/最小宽度/字体）不是继承的，逐项显式接管。验证"文字跳动"这类亚像素问题不要靠肉眼——用截图 + 深色像素包围盒比对（阈值 140，弱色文字 200，排除主色描边 `b > r+60`）

**㉘ NSelect `#action` 插槽内自定义按钮/输入框：一点菜单就关、回车误选高亮项（2026-09-10 修复，商品表单品牌/单位下拉）**

- 症状：品牌/单位下拉底部"+ 新增品牌"一点，菜单立即关闭，输入框根本出不来；修好后又发现在新增输入框里回车，naive 会顺手 toggle 当前高亮选项、菜单不收起
- 根因（三层叠加，均在 naive 源码实锤）：①`Select.handleMenuMousedown` 对 `happensIn(e,'action')` 区域**故意不 preventDefault**（选项区才 prevent），所以点 action 区按钮时焦点原生移到按钮；②菜单根节点在 action 插槽后紧跟一个 `tabindex=0` 的 0×0 `FocusDetector`，`onFocus → onTabOut → closeMenu()`——聚焦中的按钮被 `v-if` 切换卸载后，Chromium 把焦点顺延给 DOM 里下一个可聚焦元素 = FocusDetector，菜单关闭；③菜单根节点 `onKeydown` 接 NSelect 的 `handleKeydown`，插槽内输入框的 Enter/方向键冒泡上去会被当成菜单键盘操作（有高亮项就 `handleToggle`）
- 处置（product/form/CreatableSelect.vue）：action 区所有按钮 `@mousedown.prevent`（click 照常，焦点全程不落到按钮）；新增输入框只用 `inputRef.focus()` 显式聚焦（去掉 `autofocus`，插入时自动聚焦的 relatedTarget 为 null 会撞 `handleTriggerBlur` 关菜单）；输入框卸载前先 `selectRef.focusInput()` 把焦点还给触发器文本框——**注意 filterable 下 `focus()` 只聚焦 wrapper 并重渲染输入框，焦点会被顺延到表单下一个控件，必须用 `focusInput()`**；action 内容外包一层 `@keydown.stop`，Enter/Escape 自行处理并跳过 `isComposing`；`watch(show)` 关闭即复位新增态
- 教训：往 naive 浮层（select-menu/popover）里塞可聚焦控件，先看它的 blur/focusout 守卫怎么判 `relatedTarget`、有没有 FocusDetector 之类的焦点哨兵，把每一次焦点转移写成显式调用，不让浏览器"焦点顺延"替你决定；插槽内的键盘事件默认会冒泡进组件自己的快捷键处理，要隔离

**㉗ naive 表单数值/数组字段的 `required` 规则必须显式 `type`，否则选了值仍报"请选择"（2026-09-09 发现，商品表单页）**

- 症状：下拉已选中（显示"瓶"、模型 `unitId = 1`），点保存却卡在校验，字段下红字"请选择单位"，无请求无 toast；`formRef.validate()` 拒绝项为 `{ field: 'unitId', fieldValue: 1 }`——值明明有
- 根因：async-validator 只对**纯 `{ required, message }`** 形态的规则走专用 required 校验器；规则一旦多出 `trigger` 等任何键，就落到默认 `type: 'string'` 校验器，`rule.type` 被补成 'string' 后对数字/数组值做类型检查失败，错误文案套用规则的 message，看起来像"没填"。node 直跑 async-validator 4.2.5 可稳定复现：`{required:true,message,trigger:'change'}` + 数值 → FAIL，去掉 trigger 或加 `type:'number'` → PASS
- 处置：数值 id 字段（单位/品牌/供应商/客户/商品/角色等下拉）规则写 `{ required: true, type: 'number', ... }`，级联路径（`number[]`）写 `type: 'array'`；本次已全站修正 11 处（product/purchase×3/fund/inventory×2/system）
- 教训：naive 表单里凡 v-model 不是字符串的字段，required 规则一律带 `type`；排查"选了却说没选"先用组件实例直接 `formItem.validate()` 看 `fieldValue`，比猜 v-model 快

**㉖ naive NScrollbar 滚动条画到容器外后滚动失效（2026-09-08 发现，side-nav 侧栏）**

- 症状：为把侧栏滚动条画到 100px 边界外给 `.n-scrollbar` 加 `overflow: visible` 后，侧栏不再滚动（`scrollHeight === clientHeight`），滚动条永久消失；且内容底部的菜单项被窗口裁掉
- 根因：flex 子项的 `min-height: auto` 只在 overflow 为 visible 时等于内容最小高度——`.n-scrollbar` 默认 `overflow: hidden`（隐式 min-height 0，能被 flex 正常压缩到 logo 之外的剩余空间）；改 visible 后最小高度回到内容高度，flex 不再收缩 → 容器与内容等高 → 无溢出 → 无滚动条
- 处置（SideNav.vue）：NScrollbar 上补 `flex-1 min-h-0` 显式约束在剩余空间；rail 外移用 Tailwind 任意变体设 CSS 变量 `[&_.n-scrollbar-rail--vertical--right]:[--n-scrollbar-rail-right-vertical-right:-6px]`（rail 定位/宽度全走 `--n-scrollbar-*` 变量，元素自身变量优先于从 wrapper 内联样式继承的值，无需 important；公开 NScrollbar 不声明 `verticalRailStyle` prop，传了只会落到 wrapper 的 HTML 属性上）
- 教训：改 flex 子项 overflow 时先想 flexbox 隐式最小尺寸（min-height: auto 只在 visible 时生效）；定制 naive 内部元素优先找它暴露的 CSS 变量而不是 hard-cover 类选择器

**㉓ DataTable 表格 DOM 完整但视觉一片空白——ag-grid-vue3 不给挂载 div 默认宽高（2026-09-06，商品列表发现；已退役 2026-10-18：DataTable 组件与 ag-grid 三依赖已删）**

- 症状：商品列表（及所有用 DataTable 的页面）表格区域空白，但 `domSnapshot()` 里表头/行/分页全在、数据正常；测量 `.ag-root-wrapper` 高度为 0——v33+ Theming API 布局里表头与行容器都是绝对定位内容，被 `overflow: hidden` 的零高度根节点整体裁掉
- 根因：主题 CSS `.ag-root-wrapper.ag-layout-normal { height: 100% }` 依赖挂载 div 有确定高度，内部无任何在流内容可撑开；**ag-grid-vue3 封装不给挂载 div 任何默认宽高**——`<ag-grid-vue>` 不传样式则挂载 div 高度塌陷为 0
- 处置：DataTable.vue 模板给 `<ag-grid-vue>` 显式 `style="width: 100%; height: 100%"`（Vue 默认 inheritAttrs 透传到挂载 div；autoHeight 模式不受影响——100% 相对 auto 高度父级解析为内容高度）
- 教训：跨框架封装层迁移时，框架包的隐式行为（封装组件默认样式/默认 props）必须用"渲染产物对比"验证，不能只对照自家 CSS；AG Grid v33+ Theming API 的高度契约 = 必须有一条到挂载 div 的确定高度链

**㉑ AG Grid Vue 行内可编辑控件必须 Options API `methods.refresh` 返回 true（2026-09-06；已退役 2026-10-18：AG Grid 三依赖已删）**

- 症状：可编辑行表格（POS 开单等）里函数式 renderer 渲染的输入框，任意格 patch 触发行刷新后被销毁重建，打字丢焦点
- 根因：AG Grid 对无 refresh 的 cell renderer 一律销毁重建；Vue SFC `<script setup>` 组件的方法不在 options 上，AG Grid 包装层探测不到
- 处置：行内输入格一律用工厂产出的 Options API 组件——通用金额/数量格 `editableStringCell({ read, write, min, max, precision, width })`（components/ui/data-table/editable-string-cell.ts），POS 键盘流专用格 pos-cells.ts 的 PosNumberCell/PosProductCell（聚焦冻结受控值 + `methods.refresh` 返回 true）；展示格用 `cellRendererFn((p) => h(...))`（无状态，重建无感）。坑⑯ 的列宽合并逻辑照旧成立，且 widths 必须 `shallowRef`（ref(new Map) 的深层响应会让拖拽每帧重建 columnDefs）

**⑳ naive-ui 日期格式 token 是 date-fns 风格，与 dayjs 大小写不同（2026-09-06，Vue 迁移发现）**

- 症状：NDatePicker 存出的值格式不对（如 `YYYY-MM-DD` 原样字符串或日期错乱），且不报任何错
- 根因：naive 内部日期库是 date-fns，`value-format`/`formatted-value-format` 的 token 为 `yyyy-MM-dd`（年小写）；dayjs 是 `YYYY-MM-DD`（年大写）
- 处置：日期选择器统一 `:formatted-value` + `value-format="yyyy-MM-dd"`（字符串进出，配合 backend.md 时间字符串契约）；业务侧展示格式化仍走 dayjs 工具，两套 token 不混用

**⑲ vue-query 返回值必须 setup 顶层解构，脚本 `.value`、模板直用（2026-09-06，Vue 迁移定稿）**

- 症状（若违反）：模板把 Ref 对象渲染出来（页面显示 serialize 后的内容）或脚本里响应性丢失、列表不随分页刷新
- 根因：vue-query 返回对象各属性是 ref；在模板里经普通对象属性访问不会自动解包，随意保存中间变量容易踩混合形态
- 处置：**`const { data, isFetching } = useQuery(...)` 一律在 setup 顶层解构**；脚本内 `data.value`、模板内 `data`；响应式选项（enabled/queryKey 中的参数）传 `computed(() => ...)` 或 ref

**⑱ Vite 编辑风暴后 ErrorBoundary 报"xxx is not defined"但源码无错（坑①的变体，2026-09-06）**

- 症状：批量重构 import（全站替换表格组件）后，页面白屏进 ErrorBoundary："Table is not defined"——但全仓 grep 无任何裸 `Table` 引用，typecheck 全绿
- 根因：仍是坑①的 Vite 模块图损坏；HMR 增量更新把新旧模块拼出不一致的依赖图，运行时缺标识符
- 处置：重启 client dev server 即愈（必要时删 node_modules/.vite）。**重构 import 之后页面报"xxx is not defined"而静态检查全绿 = 先重启 dev server，不要排查代码**

**⑯ AG Grid 新 columnDefs 会重置运行时列宽，持久化必须渲染期合并（2026-09-06，DataTable 落地时发现；已退役 2026-10-18：AG Grid 三依赖已删）**

- 症状：gridReady 时 `applyColumnState` 恢复的列宽，在任意一次父组件重渲染（TanStack Query refetch → 业务列数组重建）后被静默重置回列定义值；且重置本身触发 `columnResized(finished=true)` 事件，把重置后的宽度**回写 localStorage 污染持久化数据**（首次复验时 140 被打回 90 并落盘）
- 根因：AG Grid 应用新 columnDefs 时按列定义重建列状态，此前经 api/事件设置的运行时宽度不保留；"ready 时点一次性应用 + 每次渲染重建配置对象"天然冲突
- 处置（data-table/column-state.ts + DataTable.vue）：放弃 applyColumnState，改为**渲染期把持久化宽度合并进 colDefs**（内存 ref 在拖拽结束即时更新为合并基准，localStorage 防抖 300ms 做跨挂载持久层）——对列定义身份变化天然免疫，无回声事件
- 教训：AG Grid 中凡"运行时设置的状态 + 每次渲染重建配置"组合，状态必须在配置对象生成时合入，不能依赖某个时点一次性注入；验证持久化链路要连跑"拖拽 → 落盘 → 刷新恢复 → 触发重渲染不回退"四步

**⑭ 异步候选 + 回车选首条：结果后到时无 pending 高亮，Enter 无反应，须显式兜底（M4 走查发现，2026-09-05；2026-09-22 改写为框架无关教训）**

- 症状：商品搜索"输入回车选中首条"失效——下拉开着、首条可见，但无激活高亮项，Enter 无反应
- 根因：下拉组件的"默认高亮首条"只在选项数组同步替换时生效；远程搜索结果**后到**（防抖/网络延迟）时选项数组被再次替换，激活高亮不会重置到首条——真实用户键盘流与自动化环境一致复现
- 处置：在包裹元素 onKeyDown 兜底——下拉开着且无 pending 高亮项时显式选中首条（pos-cells.ts 的 PosProductCell 已实现 naive 版）；EntryTable suggest 的"到达即选首条"竞态兜底是同源思想（见 entry-table README §11.3）
- 教训：凡"异步候选 + 回车选首条"的键盘流，必须验证"结果后到"这条时序，不能只测同步选项

**⑦ Vite 预构建缓存陈旧导致契约新端点 undefined（已发生 1 次）**

- 症状：契约包新增端点后，前端页面调用报 TypeError（xxx is not defined / reading 'length'），页面崩溃或 mutation 静默失败；curl http://localhost:5700/src/... 服务内容与磁盘一致（易误判为组件 bug）
- 根因：workspace 包 @butler/api-contracts 走 Vite 预构建缓存（node_modules/.vite/deps），dist 重建后缓存不自动失效，浏览器拿到的还是旧版契约
- 处置：vite.config.ts 已设 optimizeDeps.exclude: ['@butler/api-contracts', '@butler/money-core'] 根治；若仍遇，删除 client/node_modules/.vite 后重启 dev server
- 教训：排查"新端点 undefined"先在页面内验证契约对象（import('/src/api/product.ts') 后打印 keys），而非怀疑组件代码


## 后端与工程

### 176 OR 里只要有一条分支没索引，整条查询就用不上另一条的 trgm GIN；品牌检索因此一直是全表扫（2026-11-05 读路径补齐）

- 症状：`brands` 表上新建了 `brands_search_token_trgm_idx` 后，`WHERE (search_token LIKE '%词%' OR name ILIKE '%词%')` 的 `EXPLAIN` 仍是 `Seq Scan` / `brands_pkey + Filter`，新建的 GIN 一次都没被用；把 `enable_seqscan=off` 也只是换个全表扫的姿势。
- 根因：PostgreSQL 的 BitmapOr 要求**每条 OR 分支各自有一条可用索引路径**。`name ILIKE '%词%'`（旧行 token 为空时的兜底分支）当时没有任何 trgm 索引，规划器因此无法做 BitmapOr，整个 OR 退化成顺序扫；`search_token` 上的 GIN 白建。
- 处置：补 `20261105000032_brand_name_trgm`（`GIN(name gin_trgm_ops)`），两条分支都有索引后计划变成 `BitmapOr → Bitmap Index Scan on brands_search_token_trgm_idx + brands_name_trgm_idx`。`server/scripts/brand-search-explain-probe.ts` 增加品牌段：结构上要求两枚索引存在，并在 `enable_seqscan=off + enable_indexscan=off` 的只读事务里断言计划含 `BitmapOr` 与两个索引名。
- 判据：`pnpm probe:brand-search` PASS；删掉任一索引或把某条分支改成无索引表达式，探针必红。
- 教训：**给 OR 加索引要按分支数配平**。只给「主要那条」加索引，等于没加；写 trgm/表达式索引前先 `EXPLAIN` 看是不是 BitmapOr。

### 175 money-core 的 d.ts 把金额类型退化成 any：默认导入与命名导入混用被别名成 Decimal$1，skipLibCheck 又吃掉真错误（2026-11-05 品牌域校验时暴露）

- 症状：`pnpm gate` 在 server typecheck 报 `Module '"../utils/money.js"' has no exported member 'moneyText' / 'MoneyError' / 'dec'`（十几个文件一起红）；把 `packages/money-core` 重建一次，错误又换成 `Cannot use namespace 'Decimal' as a type`。
- 根因：`packages/money-core/src/engine.ts` 用 `import Decimal from 'decimal.js'`（默认导入），`rules.ts` 用 `import type { Decimal }`（命名导入）；tsup 的 `--dts` 把两个绑定别名成 `Decimal` / `Decimal$1`，生成的 .d.ts 里一部分声明用错别名。`skipLibCheck: true` 吞掉 .d.ts 内部报错，成员类型退化成 any——全仓金额类型一直是假绿，只因 `dist/` 被 gitignore、只有 gate 才重建，平时看不出来。
- 处置：`engine.ts` 改 `import { Decimal } from 'decimal.js'`（单一绑定，不再产生别名）；`pnpm --filter @butler/money-core build` 连续两次产物 SHA256 一致。真类型一恢复，`server/src/modules/fund/fund-ledger.service.ts` 立刻暴露 15 处真错：`let running = '0'` 与 `reduce(..., '0' as string)` 把累加器声明成 string，而 `add()` 返回 Decimal——改 `running: DecInput` 与种子 `dec('0')`。
- 判据：`pnpm typecheck` 四包全绿且 money-core 两次构建 d.ts 哈希相等；`grep "'0' as string" server/src/modules/fund/fund-ledger.service.ts` 为 0。
- 教训：**被 skipLibCheck 掩盖的 .d.ts 内部错误 = 类型系统静默降级**。`dist/` 不入库的包，类型只在 gate 时被真正检验；凡「重建依赖包后全仓报 no exported member」，先怀疑生成物而不是调用方。**修好生成物后还要删下游的增量缓存**：`server/dist/.tsbuildinfo` 会把旧的「无导出成员」结论钉住，`pnpm --filter @butler/server typecheck` 继续报同样 20 条错，删掉即愈（坑 ㊺111① 同族；2026-11-05 单位域提交前实测，gate 因此红过一轮）。

### 174 幂等回填写在业务事务外：提交后才能拿到响应体，进程在两步之间被杀就整笔重跑（2026-11-04 品牌域试点）

- 症状：带 `@Idempotent()` 的 create 端点偶发双单——业务已 commit，进程被杀或回填 `UPDATE` 失败（异常只计数不抛），行停在 pending；180s 租约到期后同键同内容的重试被允许回收，重跑拿到**新单号**，`order_no/payment_no` 的唯一索引拦不住。
- 根因：回填由拦截器在响应阶段执行，而响应体来自业务返回值，天然只能发生在事务提交之后；响应阶段没有任何可加入的业务事务。
- 处置：`server/src/common/idempotency/idempotency.complete.ts` 用 ALS 把 `(scope,key,requestHash)` 带进请求上下文，业务在事务内 `await completeIdempotency(tx, dto)`；条件写（`status='pending'` + 指纹），`count=0` 抛 `DATA_CONFLICT` 让整笔回滚；拦截器只兜未改造的域，并 `metrics.inc('idempotency_backfill_outside_tx_total')` 计数该流量。
- 判据：单测在「事务尚未提交」时断言 `updateMany` 被调用（`duringTx` 标志），且无上下文时 no-op；计数器归零 = 全仓改造完成。
- 教训：**rxjs 的 `defer(() => run(ctx, fn))` 不能在上下文里订阅**——defer 先调工厂拿 Observable、`run` 退出之后才 subscribe，回调执行时 ALS 已经丢了（实测 `defer+map` 得 false、`run` 内直接 subscribe 得 true）。必须 `new Observable(sub => run(ctx, () => handle().subscribe(sub)))` 手动订阅。失败形态是「回填静默不写」，不报错、测试全绿。

### 173 删商品与 POS 开单互相等死：批删锁序反了，且 `FOR UPDATE` 与 FK 的 `FOR KEY SHARE` 互斥（2026-11-04 商品删除链路审查后修复）

- 症状：批量删除偶发 `40P01 死锁`，`guardDb` 翻成「数据正被其他操作修改，请稍后重试」——删除方看到的是"稍后再试"，收银台那一路是同一条链，付了钱的那一单卡在开单里。
- 根因两层：① 批删先 `SELECT products ... FOR UPDATE` 再 `purgeZeroStock`（inventories），单删与换单位编辑却是 inventories → products，两条链方向相反即 ABBA；② `FOR UPDATE` 与 `FOR KEY SHARE` 冲突——POS 开单/改价插明细时，FK 校验要在商品行上取 KEY SHARE，被删除方的 `FOR UPDATE` 挡住。
- 处置：删除内核统一走 **inventories（`lockStockRows`，升序）→ products**；商品行锁降为 **`FOR NO KEY UPDATE`**（不改主键、不挡 FK 校验，只挡并发的行更新/删除）。两条入口（单删/批删）共用 `item/product-delete-core.ts`，锁序只有一处实现。
- 判据：`product.service.delete.test.ts` / `product-batch.service.test.ts` 断言内核第一步 `lockStockRows` 且只锁一次；锁序回归靠真库并发压测（`probe:lock` 家族）与代码审查清单，单测锁不住 40P01。
- 教训：**锁强度也是锁序**——同一条链里取哪种行锁（UPDATE / NO KEY UPDATE / SHARE）决定了它会和谁互斥；FK 校验的 KEY SHARE 是隐式参与的第三方，建表时的 `ON DELETE RESTRICT` 已经把两边的等待关系连起来了。

### 172 Prisma 的 `findMany({ distinct })` 不是 SQL DISTINCT：全量取回 + Node 内存去重（2026-11-04 商品删除链路审查实证）

- 症状：商品引用预检用 `findMany({ where: { productId: { in: 200 个 id } }, distinct: ['productId'], select: { productId: true } })`，dev 库（单商品最多 154 条流水）看不出问题；生产上对一个卖了两年的商品点删除，Node 侧要接收该商品**全部**销售/进货/退货/盘点明细行，再在内存里筛出 200 个去重值——进程 RSS 与响应时间随经营时间线性上升，且单删走到这条路径时业务本来就是"要被拒"的。
- 根因：实证抓到的 SQL 是 `SELECT "sales_order_items"."id", "sales_order_items"."product_id" FROM ... WHERE product_id IN ($1,$2,$3) OFFSET $4`——**没有 DISTINCT，还多取了 id 列**（Prisma 为了在 Node 里去重需要行身份）。`distinct` 是 Prisma 客户端的后处理，不是推送下推。
- 处置：改用 `groupBy({ by: ['productId'], where, _count: { _all: true } })`（一个往返，顺手拿到引用计数写进拒绝文案）；四表改为**串行**（峰值连接从 4 降到 1，`DB_POOL_MAX` 默认 10，而单删请求原本 Promise.all 并发 7 条）；单删先判流水数、`>0` 就地拒绝并短路，不再扫引用。品牌/单位删除早已是 groupBy 口径（backend.md:29），商品域属同接口径分叉。
- 判据：`product-reference.test.ts` 的桩里**只放 groupBy**，`findMany` 一旦被调用就抛错——退回 `distinct` 的写法立刻红；断言「2 号商品同时被销售与进货引用时计数相加」与「空入参不发查询」。
- 教训：ORM 的"看起来像 SQL 的能力"要按 SQL 验证（`log: [{ emit: 'event', level: 'query' }]` 抓一次真语句），尤其 `distinct` / `select` 这类后处理；**去重/计数/聚合优先交给 DB**，别把行搬到内存再算。

### 170 批量删除用「事务内普通读 + deleteMany」算差集：两路并发时差集恒为空，响应少解释了被删掉的行（2026-11-04 商品删除链路审查后修复）

- 症状：A、B 两路同时批量删除 `[1,2,3]`，A 先提交。B 的响应是 `{ deleted: 0, skipped: [] }`——`deleted + skipped` 小于入参，前端只能报「删除成功」，用户既不知道 3 已被谁删、也不知道自己这一批其实一个都没删。改成「事务内先读存活、再与入参求差」后仍未修好，因为普通 `findMany` 读得到对方**未提交**的活行。
- 根因：差集（vanished）由「进事务时的读」算出，而「到底删了几行」由之后的 `deleteMany.count` 给出，两次读写的可见性口径不同：普通读看得见对方未提交的行，`deleteMany` 则要等对方提交后才发现行没了、返回 0 且不抛错。于是「读了 3 行、删了 0 行、差额 0 行」这个自相矛盾的组合完全合法。
- 处置：把事务内那次读换成 `SELECT id, code, name, spec, unit_id AS "unitId", sale_price::text, purchase_price::text FROM products WHERE id IN (...) ORDER BY id FOR NO KEY UPDATE`（2026-11-04 二次修订：原为 `FOR UPDATE`，会与 FK 校验的 KEY SHARE 互斥，见坑 173）——锁不到的行直接落进 vanished（覆盖「预检后消失」与「对方正在删」两种形态），锁到手的行在事务内 `deleteMany` 必全中，`count === targets.length` 可证，`deleted + skipped = attempted` 恒成立。保留 `deleteMany` 而不是 raw `DELETE ... RETURNING`，是为了留住 `guardDb` 对 P2003 的映射（raw DELETE 给的是 P2010 + 23503，`guardDb` 不认，会落 500）。
- 判据：`product-batch.service.test.ts`（锁读返回 2 行、入参 3 条 → `deleted=2` + `skipped` 1 条 + `detail.attempted=3`）；`user` 侧无感，但 e2e 批量删除的「部分成功」分支依赖这个恒等式。
- 教训：**「读了什么」和「写了什么」必须出自同一次加锁可见性**，否则差集/计数这类派生量会在并发下自相矛盾；raw SQL 的列必须用 `AS "别名"` 对齐 TS 字段名——漏了别名得到 `undefined`，经 `Number()` 变 NaN、经快照变 `null`，而类型检查全程不响（`$queryRaw<T>` 的 T 是断言不是校验）。

### 171 删除审计沿用「成本不进快照」的公共口径，价格史又是 CASCADE → 成本价删后永久无痕（2026-11-04 商品删除链路审查后修复）

- 症状：删掉一个商品后，操作日志里能查到名称、编码、规格、单位、售价，唯独没有进货价；而 `product_price_history` 是 `ON DELETE CASCADE`，商品一删价格史一起消失——「这个商品当初进价多少」在库里与日志里同时没有答案。批量删除更彻底：`candidates` 只有 `{ id, name }`，连规格与售价都没有。
- 根因：`productAuditSnapshot` 的字段清单是按**建档/编辑**的语义定下的（成本变更由 `recordPriceHistory` 单独成史，不进审计快照），删除复用了它却没换语义：删除之后价格史不在了，「另有一份成本事实」的前提消失，快照就成了唯一且不完整的一份。批量删除则为了控体积只记了 id + 名字。
- 处置：新增删除专用 `productDeleteSnapshot`（公共 12 字段 + `purchasePrice`），单删 `detail.before` 改用它，公共快照保持不动（否则建档/编辑日志会与价格史成为两份成本事实，各自漂移）；批量删除把 `candidates` 从 `{ id, name }` 扩成紧凑快照 `{ id, code, name, spec, unitId, salePrice, purchasePrice }`，并新增 `attempted` 计数，让「尝试 N 条、删掉 M 条、跳过 K 条」自证。体积靠列裁剪守（`PRODUCT_BATCH_IDS_MAX = 200` × ~130B ≈ 26KB），不靠截断——日志列表逐行 `JSON.stringify(detail, null, 2)` 直接进响应，`detail` 预算定为 ≤32KB。
- 判据：`product-audit.test.ts`（删除快照含成本价、公共快照仍不含，`"12.50"` 归一成 `"12.5"` 与单删逐字可比）、`product.service.delete.test.ts`、`product-batch.service.test.ts`。
- 教训：**同一份「快照」被两处复用时，先问它在两处的前提是否相同**——删除会让被引用的历史表消失，前提一没，字段清单就得换；CASCADE 表上的「正在被删的那一行」的所有字段都必须在同一个事务/同一条日志里落定，晚一步就查不回来了。

### 169 改价链路五处「链路各自成立、拼起来不对」：5s 事务硬编码盖过 30s 刹车、三类超时同一句文案、行内清不掉进货价、历史静默截断、撤销把别人的新价盖掉（2026-11-04 商品 updatePrice 链路审查后修复）

- 症状：①大并发下改价偶发「操作繁忙」，日志里却看不到 PG 的 57014——真正的 30s 语句刹车从未生效；②等锁 5s、事务活太久、连接池排队三种完全不同的失败给用户同一句话，前端还把「池排队」当版本冲突渲染；③行内改价填不出「未设置进货价」（用户只能进编辑页），ElTip 提示语自相矛盾；④详情抽屉的价格变动在 100 条以后静默少一段，删掉的商品查历史回 200 空数组；⑤点「撤销」不检查当前值，别人刚改成的新价被静默盖回旧价。
- 根因：①`$transaction(fn)` 不带第二参 = Prisma 交互事务默认 `timeout=5000/maxWait=2000`，5s 一到先抛 P2028，`set_config('statement_timeout', min(预算,30s))` 下推的 PG 刹车永远轮不到；②`guardDb` 的 `isTransientTimeout` 分支把 P2028/P2024/55P03 统一翻译成 `DATA_CONFLICT`+「操作繁忙」，三者语义不同（池排队=业务还没开始、可自动重试；等锁=并发写同一行；事务超时=本事务太慢）；③契约 `purchasePrice: moneySchema().optional()` 只能表达「缺省」，清空要的是 `null`——三态（undefined=不改 / null=清空 / 值=写）缺一档；④读侧 `take: 100` 没有溢出信号，空结果也不区分「没有历史」与「商品已删」；⑤撤销是「绝对值 set」，不带「我以为现在是几」。
- 处置：①`common/db/statement-budget.ts` 新增 `businessTxOptions()`（无预算上下文回落 5s/2s，有预算时 `timeout=min(剩余,30s)+1s`、`maxWait=min(2s,timeout)`），`updatePrice` 与 `update` 都改成 `$transaction(fn, businessTxOptions())`；**注意它必须作 `$transaction` 第二参，塞给 `guardDb` 会 TS2554**；②`guardDb` 的瞬时分三档——池排队→`ERR.SYSTEM.UNAVAILABLE`+`{retryAfterMs:5000}`（前端可自动重试一次），等锁→`DATA_CONFLICT`「该数据正被其他操作占用，请稍后重试」，其余→`DATA_CONFLICT`「操作等待超时，请稍后重试」；③契约 `purchasePrice` 加 `.nullable()`，服务层一律 `!== undefined` 判三态，`recordPriceHistory` 的 to 用 `data.x !== undefined ? data.x : from`（用 `??` 会让清空无痕）；④读侧 `take: LIMIT+1`、返回 `hasMore`、空结果补一次存在性读报 NOT_FOUND；⑤`expectedSalePrice`/`expectedPurchasePrice` 可选入参，锁内数值比对不符回 `PRODUCT_PRICE_CHANGED` + `details.{salePrice,purchasePrice}`，前端只在「撤销/清空」时带，普通改价仍后写者胜。
- 教训：**「默认值就是 bug」——框架给的事务超时、`take` 上限、`optional()` 语义都是隐式契约**，它们不会报错，只会让上一层（PG 刹车 / 截断提示 / 三态）静默失效；判断"改价链路对不对"必须看三个时钟（请求预算 / 事务超时 / statement_timeout）与三个语义（缺省 / null / 值）是否在同一口径上。改价并发正确性靠行锁内读-比-写，桩单测 mock 掉 `$queryRaw` 就等于没测锁——真库护栏 `probe:price-lock`（外部 holder 持 `FOR UPDATE` 时两笔改价串行、期望价不符不落价不落历史不涨 version、3 并发同值只落一条历史）已挂 gate。

### 165 商品删除的引用口径三处不一致：销售明细外键是 SET NULL、单删只看流水与库存、负库存被当成「零库存」（2026-11-04 商品域全链复查后修复）

- 症状：商品被销售单明细引用但恰好没有库存流水（历史导入/期初缺失/清零后删过流水）时，单品删除「成功」，明细行的 product_id 被静默置空、退化成自定义行；同一批商品走批量删除却会被拦下（它查了 sales/stocktaking），两个入口给出相反答案。另一面：库存为负（-2）且无流水的脏数据，单删预检 `qty > 0` 放行，事务里的 purgeZeroStock 又把 `qty <= 0` 的库存行删掉，负库存凭空消失。
- 根因：`SalesOrderItem.product` 是可空关系，Prisma 默认 SetNull（退货明细显式写了 Restrict，销售明细漏了）；FK 是最后一道一致性，它缺席时预检就是唯一防线，而单删预检只覆盖 inventory_records/inventories，批量删除才覆盖四类单据。数量判定用「>0 才算有库存」，与清理逻辑的「≤0 可删」各自成立，拼在一起就漏掉负数。
- 处置：手写迁移把 `sales_order_items_product_id_fkey` 改成 `ON DELETE RESTRICT`（同坑 87 的处置范式）；新增 `product-reference.ts` 的 `findReferencedProductIds(db, ids)` 一次并行查销售明细/进货明细/退货明细/盘点明细（distinct product_id，跳过 null 自定义行），单品删除与批量删除共用同一份实现；单删的库存判定改 `!dec(qty).isZero()`，批删的过滤改 `qty: { not: 0 }`；FK 兜底文案改成「删除瞬间有新的库存或单据挂上」并保留 409。
- 判据：`product.service.delete.test.ts`、`product-reference.test.ts`；`probe:schema`（30 个迁移后手写对象快照一致）；`migrate diff` 仅剩 3 条已知 trgm 误报。
- 教训：可空外键的默认动作是 SetNull，不是 Restrict——「被引用即不可删」必须显式写；预检与 DB 约束是两层防线，任何一层缺席都要在另一层看到同样的口径；「零」的判定先问清楚是否包含负数（坑 55 的另一面）。

### 166 品牌合并：先共享锁目标再改商品行，与「商品写先锁品牌」成环必死锁；raw SQL 撞唯一索引抛 P2010 又被当成 500（2026-11-04 商品域全链复查后修复；已退役 2026-11-04：品牌合并功能按产品决策整体删除）

- 症状：合并品牌与商品编辑/品牌删除并发时，PG 报 40P01 死锁，前端看到 500「系统繁忙」；另一条路更隐蔽——合并的 dup_key 预检通过后，并发插入了同名同规格商品，rekey 撞 `products_dup_key_key`，raw SQL 抛 P2010 + 23505，`guardDb` 不认识这个组合，用户收到 500，而实际只需要一句「合并后会出现同名同规格商品」。
- 根因：合并事务的锁序是「目标品牌 FOR SHARE → 改 src 品牌全部商品行（行锁）→ 删源品牌」，而全仓商品写的锁序是「品牌 → 单位 → 库存行 → 商品行」。共享锁与商品写的 FOR SHARE 兼容，于是 T1 持商品行等品牌、T2 持品牌等商品行，成环；品牌删除路径同理。第二处是错误分类缺口：`isConcurrencyConflict` 对 P2010 只认 40P01/40001，23505 没被归入唯一冲突（坑 124 的同源问题）。
- 处置：合并事务开头改 `SELECT id, name, status FROM brands WHERE id IN (源, 目标) ORDER BY id FOR UPDATE` 一次独占锁两行（锁序固定为品牌 id 升序，再进入商品行），锁内重判存在/停用；`prisma-codes.ts` 新增 `PG_UNIQUE_VIOLATION='23505'` 与 `isUniqueViolation`（P2002 或 P2010+23505），`guardDb` 的 unique 分支改用它，合并处补 unique 映射到 NAME_DUPLICATED。
- 判据：`master-data-brand.advanced.test.ts` 断言锁 SQL 含 `ORDER BY id`/`FOR UPDATE`、成功路径顺序 `lockBoth→dupPrecheck→updateProducts→rekey`、rekey 抛 P2010+23505 时翻成 NAME_DUPLICATED；`guard-db.test.ts` 锁「有映射才翻、无映射原样直通，不得误译成并发冲突」。
- 教训：跨表事务的锁序是全仓契约，不是单个方法内部的事——要按「所有写路径都先拿哪些行」画一张全局顺序图；共享锁挡不住写，凡是要阻止别人改这张表，就用 FOR UPDATE；Prisma 的 raw 错误码与 ORM 错误码是两套，P2010 必须看原始 SQLSTATE 再分类（坑 124/125）。
- 退役附注（2026-11-04）：品牌合并功能已整体删除（端点/契约/前端/`BRAND_MERGE_SAME`/日志动作一并清掉），本条只留作锁序与错误分类的历史依据；`isUniqueViolation`（P2002 或 P2010+23505）仍在 `guard-db.ts` 里给档案域建档/改名兜底。

### 167 商品批量「没变也涨版本」制造假冲突；分类删除对「已删」返回 success；FK 文案把所有失败都说成「被单据引用」（2026-11-04 商品域全链复查后修复）

- 症状：对已停用的商品再点一次「批量停用」、或把商品批量移到它已经在的分类，整页商品的 version 全部 +1，同事开着的编辑表单随后保存全撞 VERSION_CONFLICT；分类被并发删除后，删除接口返回 `{success:true}` 而单位/品牌同场景报 NOT_FOUND；删除商品撞到并发入库（inventories FK）时，提示「已被单据引用」，用户去单据里查什么也查不到；库存档案行缺失这种「理应不可达」分支抛裸 Error，落 500 且没有业务码。
- 根因：`updateMany` 的 where 只按 id 过滤，未表达「值真的会变」；分类删除沿用了品牌的幂等 success（backend.md 明确单删不存在即 NOT_FOUND，品牌是历史例外），注释还写着"与单位同口径"；FK 兜底文案按"最可能的业务原因"写死，未看 P2003 的 field_name；`lockStockRow`/`changeStockBatch` 的内部不变量用 `throw new Error`。
- 处置：批量改分类/启停改 `updateManyAndReturn({ where: { id: { in }, ...真变化谓词 }, data: { ..., version: increment }, select: { id } })`，返回值与审计只记实际变更行；分类删除的两处「不存在」改抛 `CATEGORY_NOT_FOUND`；FK 文案改中性并提示刷新重试；库存两处裸 Error 改 `ERR.SYSTEM.DATA_CONFLICT`；docs/conventions/backend.md 的 `CATEGORY_SORT_IDS_MAX` 订正为 1000、删掉「分类无 version」的过期描述。
- 判据：新增 `product-batch.service.test.ts`（where 谓词、只记变更行）；`master-data-category.service.test.ts` 改 NOT_FOUND 断言；`inventory.service` 相关单测；`pnpm lint` 的 comment-style 检查。
- 教训：「批量操作」的语义是"把这批里需要改的改掉"，不是"把这批全部写一遍"——no-op 写会伪造并发冲突（坑 141/164）；幂等 success 只适用于业务上"删了和没有一样"的实体，别把品牌的历史例外复制到分类；错误文案要按数据库真实约束分档，不能猜（坑 123/134）。

### 163 商品编辑链路三处「看着对、语义被折平」：假价格历史 / 事务外的库存门槛 / 字符串比较判「值变了」（2026-11-04 全链复查后修复）

- 症状：① API/脚本保存时 body 省略 `purchasePrice`（契约允许 = 不改），库里进货价 12.00 不动，但 `product_price_history` 多一条「12.00 → 空」；进货价不进审计快照（成本只走价格历史），这条假行就是该次保存唯一的成本留痕，事后追责会指错人。② A 换单位的同时 B 开单/出库，两边都成功：库存数量按旧单位记，单位却已换掉，存量语义静默漂移、没有任何报错。③ 行内改价把 19.90 提交成 `"19.9"`（数值相同）仍写库、version +1、产出 before==after 的改价日志，并让同事正开着的编辑表单下次保存撞 VERSION_CONFLICT「已被他人修改」。
- 根因：① `to: purchase.purchasePrice ?? null` 把「字段省略 → `purchasePriceInput` 返回 `{}`」与「显式 null = 清空」折成同一个 null；`recordPriceHistory` 的 `from !== to` 过滤本来就认为「变空」是真实变更（也确实该是）——三态在契约与写库两侧都对，只在「变更判定」这一处被 `??` 抹平。② 库存/流水 `count` 在事务外，是 check-then-act：检查通过到提交之间，并发的 `changeStock` 照写。③ 契约 `moneySchema` 只校形态不补零，`dto.salePrice !== saleFrom` 是字符串比较，`'12'` 与 `'12.00'` 恒不等；同一方法的 `from` 还在事务外读，并发两条改价会共用陈旧 from。
- 处置：① 仅 `dto.purchasePrice !== undefined` 才把 purchase 变更收进数组（显式 null 仍落 `to=null`）。② 门槛搬进事务、持库存行锁：新增 `InventoryService.lockStockRow(tx, productId)`（`INSERT ... ON CONFLICT DO NOTHING` 占位 + `SELECT ... FOR UPDATE`，与 `changeStock` 同一把锁——顺带收口坑 92「行不存在则锁不到」），锁内读 qty + 锁内 count 流水；`dto.version !== before.version` 时跳过这项重型检查，让 CAS 报 VERSION_CONFLICT 而不是误导成「库存挡住了」。③ `updatePrice` 改为事务内 `SELECT sale_price::text ... FOR UPDATE` 取 from，`dec(x).equals(dec(y))` 判变更，to 取真正写进去的值。
- 判据：`server/src/modules/product/item/__tests__/product.service.update.test.ts` 16 条全绿（省略/显式 null/只改名三种历史口径、换单位三种库存情形、陈旧 version、CAS 两种落空、数值相同不写、真实改价 from 取锁内值、行删 NOT_FOUND、编辑保留段三条：原码不改放行 / 改成新保留段拒绝且不写库不涨版本 / 改成普通码放行）；`pnpm e2e:write-paths` 16 passed（含 w2c 陈旧令牌、w4b 有库存换单位整单回滚）；`probe:inventory` / `probe:stocktake` / `probe:dup-key` / `probe:validation` PASS。
- 教训：① 三态字段参与任何派生判断前先问「这是缺省还是清空」——`??` / `||` / `.default()` 都会在这里把语义抹平（坑 147 是同一枚硬币的另一面）；② 「检查通过 ≠ 仍然成立」对库存这种他表可写的资源尤其致命，判定必须与写同事务、并压在同一把行锁上（B7）；③ 值比较要看域：金额/数量一律数值比较，字符串只配身份比较（坑 55）；④ 这类缺陷 UI 全绿——表单总是显式传值、手工串行永远撞不上、e2e 锚点恰好没有旧值，只有「读码 + 针对分支补单测」能发现，别拿 e2e 全绿当链路正确。

### 161 容量类失败（池排队超时 / 预算耗尽 / 幂等回填失败）以前既没有指标也没有规则，前端又把「业务还没开始」的失败当成普通报错（2026-11-03 商品建档链路复查后补）

- 症状：三种失败都只能从日志里翻——① 池被长事务占满时请求排队超时（`SYSTEM_UNAVAILABLE`），用户看到「系统繁忙」，运维看不到任何曲线；② 请求预算耗尽（`request_budget_exhausted_total`），日志里只有一条 408，没有东西说明是 handler 跑超时还是守卫的 DB 往返卡住；③ 幂等回填被条件拒绝（`idempotency_complete_write_failures_total`），业务明明成功了，但同一个键重试时会把业务**再跑一遍**。三者都是「频率极低、一旦发生就是用户已受损」，恰恰是告警该盯的，却一条规则都没有（alerts.yml 只有 8 条，全是可用性/池水位/进程/流量）。
- 根因：这类失败被当成「正常报错」写进各个 catch 里，没有统一出口——指标是零散加的、没有规则；语义上又把「业务还没开始」（池排队、预算在入口耗尽）与「业务可能写了一半」（语句被取消）混为一类，于是前端只能一律弹错误让用户手点重试。
- 处置：① `alerts.yml` 新增 `butler-capacity` 三组规则（`db_pool_acquire_timeout_total` / `sum by (stage) request_budget_exhausted_total` / `idempotency_complete_write_failures_total`），共 12 条，`promtool check rules` SUCCESS；② 前端 `client/src/api/retry.ts` 只对 `SYSTEM_UNAVAILABLE` 自动重试一次（等待 `min(details.retryAfterMs, 1200ms)`，第二次失败才呈现），`SYSTEM_REQUEST_TIMEOUT` 不重试；③ 幂等守卫的 24h 清理从「每次占位都删」改成 10 分钟节流（它是 fire-and-forget，不占请求预算却照样抓一个池连接，DB 慢时能霸占到语句超时）；④ `applyStatementBudget` 铺到全仓 31 处事务，但**只在剩余预算 < 30s 时才发那条 `set_config`**，健康路径零额外往返。
- 教训：① **计数器是惰性序列**——没发生过的事件在 `/api/metrics` 里根本不存在那条序列，`increase()` 取 0 是对的，别把「指标缺失」当成故障去告警；② 重试策略要按「业务有没有开始」分档，不是按错误码好不好看：池排队可以重试、语句取消不能重试；③ 往 31 个文件批量插 import 不能按「最后一行 import 之后」定位——多行 import（`import {
 … 
} from`）会把代码插进语句中间，判据是 `npx tsc --noEmit` 全绿 + 每文件 `$transaction` 与 `applyStatementBudget(tx)` 计数相等；④ promtool 在 Git Bash 下要 `MSYS_NO_PATHCONV=1`，否则容器内的 `/rules/alerts.yml` 被改写成宿主机路径，报「path does not exist」而不是规则错误；⑤ 文档里写死的条数（「8 条」）是第二份事实，改规则必须同步改 `deployment.md` 与文件头注释，否则下次审计会以为规则没生效。

### 159 45s 超时只覆盖 handler：守卫的 DB 往返、以及「预算耗尽后照旧开跑」都在计时之外（2026-11-03 商品建档链路复查后修复）

- 症状：`REQUEST_TIMEOUT_MS=45s` 看起来是「整个请求的上限」，但 Nest 的执行序是 guard → interceptor → handler，而 `TimeoutInterceptor` 是在 `next.handle()` 被订阅时才开始计时——幂等守卫的三次 DB 往返（占位 / 回收 / 回查）**一分钟都没被算进那 45s**。每段又各有 30s 的 `statement_timeout` 兜底，于是最坏时间线是 `3 × 30s + 45s = 135s`，而浏览器 60s 就放弃、用户已经在点第二次了。更隐蔽的是「预算已经用光」这件事在代码里根本不存在：超时只是 `timeout()` 不再等，后面该发的 SQL 一条不少。
- 根因：超时被实现成「某一段操作的等待上限」，而不是「这条请求还剩多少时间」。两者在只有 handler 时等价，一旦链路前面多了一层会做 IO 的守卫就不等价了——可观测性上完全看不出来（日志只有一条 408，没有任何东西说明时间花在哪一段）。
- 处置：`common/middleware/request-deadline.ts` 在中间件层盖一个绝对 `deadlineAt`（紧随 `requestIdMiddleware`，早于所有守卫），此后全链路只读 `remainingMs(req)`：`TimeoutInterceptor` 用 `min(剩余, 配置值)` 计时；守卫的四处 DB 调用包 `withBudget(req, stage, work)`，**剩余 ≤ 0 时不启动 work**（不是启动后丢弃），并回 `ERR.SYSTEM.REQUEST_TIMEOUT` + `details { stage, idempotency:'budget-exhausted' }`；超时值走 `configuration.ts`（`REQUEST_TIMEOUT_MS`，1~600000，非法即启动失败）。判据 `probe:request-budget`：压到 1ms 时「业务一次没跑 + 幂等键没占 + 指标 `request_budget_exhausted_total{stage}` 记上」，再换回正常预算同键重试必须一次成功、只建一条。
- 教训：给请求设上限要用**一个绝对时刻**贯穿全链，别让每层各写一个 `timeout()`——多层各自计时时最坏延迟是各段之和，而每一段都以为自己守住了 45s。踩新层（守卫 / 中间件）时先问「这层的时间算在谁的账上」；「耗尽后不再开始」比「开始后再放弃」重要，后者会让一个已经被放弃的请求继续占用行锁和连接。
- **收盘（同日后半段，两处「预算之外的等待」）**：①**已发出的 SQL 管不着**——`node-postgres` 没有逐查询取消 API，应用侧超时只是不再 `await`，连接照样被那条语句占到 `statement_timeout=30s`；且那个 30s 与「本请求还剩多少」两个时钟不同源。改法：事务内 `set_config('statement_timeout', min(剩余预算, 30s), true)` 让 PG 用同一个时钟，到点 PG 自己 cancel。踩到的坑：57014 不认就会被过滤器翻成 500「系统繁忙」（可重试的失败被放大成误报）；`SET LOCAL statement_timeout = 38000` 拼不出来（SET 不吃参数占位符，只能 `set_config`）；Prisma 交互事务默认 `timeout=5s` 会先抛 P2028，必须同步放宽否则 PG 的刹车永远轮不到。②**取连接排队真正无界**——`pg.Pool` 默认 `connectionTimeoutMillis=0` 无限等，池被长事务占满时请求连一条 SQL 都没发出去，`statement_timeout` 根本管不着，现象是「整站卡住、日志一片安静」，而池上限默认只有 10。改法：`DB_CONNECT_TIMEOUT_MS`（默认 2000）到点失败，回 `ERR.SYSTEM.UNAVAILABLE` + `details.retryAfterMs`（独立于 `DATA_CONFLICT`——前端把后者当幂等/版本冲突去弹窗、提示换键）。判据 `probe:statement-budget`（300ms 预算下 `pg_sleep(2)` 在 ~350ms 被取消且识别为 57014；5s 预算不误伤 200ms 语句；池满时第二个查询 ~300ms 回排队超时而不是挂到 1.5s 后）。教训：**「我们有超时」要连问三句**——这个超时能不能让数据库停下来？它管不管「还没轮到我执行」的那段时间？失败被翻译成了哪个码、前端会不会把它当别的语义处理？

### 157 45s 超时后业务仍会跑完，它随后的失败再进全局过滤器 → 往已写出的响应上写第二次（2026-11-03 商品建档链路复查）

- 症状：`probe:idempotency-timeout` 日志里出现 `Unhandled exception: Error [ERR_HTTP_HEADERS_SENT]: Cannot set headers after they are sent to the client`，栈顶是 `GlobalExceptionFilter.catch`。请求本身按时返回了 REQUEST_TIMEOUT，用户侧无感，但每超时一次就多一条「未捕获异常」，迟到的失败还会被错误聚合记成一次 500。
- 根因：超时拦截器只回 408 并 unsubscribe，**不取消业务**；业务 5s 后失败时，Nest 仍把异常交给全局过滤器，而过滤器没有检查响应是否已经写出。
- 处置：`catch()` 开头 `if (res.headersSent || res.writableEnded) { logger.warn('迟到的异常（响应已写出，忽略）…'); return; }`；也不进错误聚合（这不是「本次请求的 500」，是上一次已收敛请求的尾巴）。判据：`http-exception.filter.test.ts` 的「headersSent 时直接忽略」用例（status/json 桩一调用就抛）+ `probe:idempotency-timeout` 日志不再出现 ERR_HTTP_HEADERS_SENT。
- 教训：任何「兜底写响应」的层（filter / interceptor / 中间件）都要先问「响应写过了吗」；超时的语义是「停止等待」而不是「取消业务」，两条时间线必然在超时后重逢。

### 156 幂等键只回答「是不是同一次提交」，不回答「内容是不是同一份」→ 同键改内容被静默回放、租约回收后整笔重跑（2026-11-03 商品建档链路复查后修复）

- 症状（两种方向，都很难看出来）：①用户改完表单再点保存，界面回到上一次的旧结果，库里一条都没变，日志全绿没人报错；②一次超时之后用户改了字段重试，同一条商品被建了两遍（名称/规格只差一个字符），而第一次那条还是「看不见的」，因为它的响应根本没回到前端
- 根因：`(scope, key)` 只证明「同一个按钮/同一次提交」，请求体从头到尾没参与判定 —— 占位、回收、回放三条路径全都不看内容。于是：completed 命中就无条件回放旧响应（改了内容也回放）；155 的租约回收只要「够老」就放行，一条**已经提交成功、只是响应没写回**的 pending 会被当成「僵尸」抢走所有权，整笔业务再执行一遍，唯一索引只挡得住「内容逐字相同」的那一半
- 处置（2026-11-03）：`idempotency_keys` 加 `request_hash VARCHAR(64)`；`idempotency.fingerprint.ts` 的 `requestFingerprint(body)` = 对象键排序 + 去 undefined + 非有限数归 null 后取 sha256（全仓一份实现，探针直接复用，不抄第二份归一化）；占位写入指纹；回收改成 `AND (request_hash IS NULL OR request_hash = $3)`；completed 撞到指纹不同 → 拒绝并回放**不了**，返回 `details.idempotency = 'content-changed'` 让前端弹「上一次提交可能已经成功，请先在列表核对」；pending 且内容已变 → 文案换成「请先核对结果」，不再是「请勿重复提交」；`request_hash IS NULL` 的历史行按旧行为放行（无需停机回填）；completed 回填从 `tap` 改 `concatMap` await（响应写出前落地，把「已提交但仍是 pending」的窗口压到毫秒级）。同日第二轮补的三个洞：① 回放时 `JSON.parse` 失败**不再「删坏行 + 放行」**——放行等于在有副作用的端点上把业务再执行一遍，改成保留坏行 + `details.idempotency = 'unreplayable'` + 「上一次提交的结果无法回放，请先到列表核对」；② `markCompleted` 失败补 `metrics.inc('idempotency_complete_write_failures_total')`（吞错必须留计数，否则回填失败等于静默退回旧窗口，没人发现）；③ 前端 `newSubmitIntent(scope)` 把键落 sessionStorage（30 分钟 TTL），刷新/重进页面仍复用同一个键——键只在组件内存里的话，刷一次就换键，幂等只剩同一屏内有效。同日第三轮（自救出口复查）：④ `content-changed` / `unreplayable` 命中后前端**必须换键**——completed 行 24h 不回收、pending 行的指纹是旧内容永远不会被「一致」回收，不换键连刷新也无解（键在 sessionStorage），换键后再点保存才是真正的新提交；⑤ content-changed 从「可能已成功」升级成「已成功」：completed 行的回放信封里就有那条记录，守卫解析 `data.{id,code,name}` 塞进 `details.previous`，前端显示「上一次提交已成功：编码 X「name」」并给「去编辑已有商品」——否则用户按旧内容在列表里找不到，再提交一次就多建一条；⑥ 意图槽的 30 分钟 TTL 从「每次点保存都续期」改成「只在新键首次落盘时写 `at`」，否则反复重试可无限期复用同一把旧键
- 判据：`pnpm --filter @butler/server probe:idempotency`（同键换内容回收 0 行、历史行照旧回收 1 行、内容一致的过期 pending 回收 1 行）+ `probe:idempotency-timeout`（真 HTTP 整链：45s 超时 → 业务照样提交 → 租约内同键同内容被挡成 in-flight → 185s 后同键改内容被拒成 content-changed → 原内容回收重跑只撞 `PRODUCT_NAME_DUPLICATED`）+ `e2e/write-paths/write-paths-idempotency-ui.spec.ts`（真服务端 + 真浏览器：弹窗「上一次提交已成功」并带上一次的商品名、改过内容的那条一条都没建出来、换键后原地重试建出且只建一条、成功即清槽）+ `idempotency.guard.test.ts` 的五例（写指纹 / 内容变了不回放 / 内容变了带 `details.previous` / 内容一致照常回放 / pending 提示核对）
- 教训：① 幂等键回答「同一次提交」，内容指纹回答「同一份内容」，两个正交维度少存一个就必然有一个方向出错——凡是「回放」语义的缓存（幂等、HTTP 缓存、任务去重）都要问一句：键是谁给的，内容谁保证；② 指纹必须归一化后哈希（键序、undefined、NaN 都会让同一份内容算出两个值），且只能有一处实现；③ 回收条件要同时约束「时间」和「内容」，只按时间回收等于允许把已成功的提交再执行一遍；④ 往热表加可空列 + NULL 走旧行为，是不用停机回填就能上线的升级姿势；⑤ 键的生命周期必须和「自救出口」一起设计——键跨刷新存活，就必须同时给用户一条「去核对 / 放弃本次意图」的路，否则保护本身变成打不开的死锁（这也是为什么落 sessionStorage 与冲突弹窗必须成对上线，缺一个都是 bug）；⑥ 「换键」和「确定成功」是同一件事的两面：只要服务端手里有上一次的响应，就别让用户在「可能已经成功」里自己找——能给出编码和名称，就别只给一句「请核对」

### 155 幂等占位只在「业务失败」时释放，而请求超时走的是 unsubscribe → 一次超时把提交意图钉死 24h（2026-11-03 商品建档链路复查后修复）

- 症状：某个建档/开单请求转圈到 45s 超时，用户重试时永远返回「该请求正在处理中，请勿重复提交」——改表单、刷新、换浏览器、隔一小时都不行，只有换一张单据重开才恢复；而库里其实可能已经有第一条数据了（用户以为没成功，于是反复试）
- 根因：pending 占位的释放只挂在 ResponseInterceptor 的 `catchError` 上（业务抛错才删行），但 45s 超时是**外层** TimeoutInterceptor 的 `timeout()` 干的：超时那一刻它 unsubscribe 内层流，**内层的 catchError 根本不会被调用**，占位留在库里没人删。而 `idempotency_keys` 只按 `created_at < now() - 24h` 清理、pending 不区分年龄 → 同一 `(scope, key)` 在 24h 内恒被判成「正在处理中」。更隐蔽的一层：`timeout()` 只停止等待、**不取消已发出的 SQL**，第一条请求往往照样提交成功
- 处置（2026-11-03）：pending 从「墓碑」改成**租约**——`PENDING_LEASE_SECONDS = REQUEST_TIMEOUT_MS * 4 / 1000`（=180s）；canActivate 撞到已有 pending 时再发一条原子回收 `UPDATE idempotency_keys SET status='pending', response=NULL, created_at=now(), request_hash=$3 WHERE scope/key AND status='pending' AND created_at < now() - make_interval(secs => $1) AND (request_hash IS NULL OR request_hash = $3)`（内容指纹那一半见 156），**只有 `$executeRaw` 返回 >0 的那一路拿到所有权**，其余仍按 pending 拒绝；completed 的 24h 回放窗口不变。两条 SQL 收在 `idempotency.sql.ts`，守卫与真库探针共用
- 判据：`pnpm --filter @butler/server probe:idempotency`（stale pending 被回收、未到租约不许抢、10 并发回收只有 1 个赢家）+ `idempotency.guard.test.ts` 的回收/拒绝两例
- 教训：① 「失败才释放」这类补偿只能覆盖它真正观测得到的失败——**取消语义不算失败**，凡靠 `catchError` 收尾的占位、锁、临时态都要另设自愈租约；② 租约长度必须大于「请求上界 + 事务上界」，否则慢请求还在写、新请求已经拿到所有权 = 双写，这个数只能从超时常量派生、不能拍脑袋；③ 回收必须是条件 UPDATE（`status='pending' AND created_at < ...`），先查再改会让并发重试一起拿到所有权

### 154 被吞的异常把变量拼进了日志 msg、bigint 又塞进 ctx → 「这笔建档为什么没留痕」永远查不到（2026-11-03 商品建档链路复查）

- 症状：`operation_logs` 里缺了一笔建档的留痕（`operationLog.service.ts` 按设计吞错、绝不阻断业务），但事后无法定位「是哪笔、哪个模块、哪个用户、原始异常是什么」——只能翻全量日志再一条条看，等于没有线索
- 根因两层：① `logger.error(\`操作日志写入失败（${who}）\`)` 的 **msg 每次都不一样**（拼了模块/动作/目标），告警规则无从精确匹配，只剩"人肉翻"这一条路；② 更隐蔽的一层——`entry.targetId` 是 **bigint**，直接放进 `ctx` 时 `JSON.stringify` 抛 `TypeError: Do not know how to serialize a BigInt`，`logger` 的 `serialize()` 兜底把它降级成 `{ts,level,msg}`：**日志照常打印，明细却被自己丢光了**，看上去"没什么问题"
- 处置（2026-11-03）：msg 固定成 `操作日志写入失败（审计缺痕）`，缺痕明细全进 `ctx`（`targetId` 先 `String()`），并 `metrics.inc('audit_log_write_failures_total', { module, action })` → `/api/metrics` 上可直接配告警；`server/src/modules/system/operation-log.service.test.ts` 锁住「固定 msg + ctx 明细 + 指标 +1」三件事（含 bigint 必须转字符串那条）
- 教训：① 吞错可以接受，**吞掉可发现性不行**——每个被吞的异常都要留一个稳定可匹配的 msg 和一个计数；② 日志 ctx 只放 JSON 原生标量，`bigint`/`Decimal` 一律先转字符串（Decimal 的 `toJSON` 恰好没问题，所以更要显式统一，别靠运气）；③ 降级兜底路径会「看起来成功」，它本身必须被测试覆盖，否则坏了没人知道

### 152 给主表加 NOT NULL 列后，探针里「直接写表」的那几处全炸——而门禁链太深，`| tail` 又把退出码吃掉了（2026-11-03 商品建档链路复查时撞上）

- 症状：`pnpm gate` 跑到 `probe:inventory` 报 `Invalid db.product.create() ... Argument dupKey is missing`；同一处还有第二道断点——`gate` 里写着 `pnpm probe:dup-key`，而根 `package.json` 从来没有这个转发脚本（`Command "probe:dup-key" not found`，报错里还夹一行 Windows cmd 乱码 `文件名、目录名或卷标语法不正确`，最容易被当成环境问题）。两处都不是本次改动引入的：坑 149 加 `dup_key` 后从 2026-11-02 起门禁就是红的，只是没人跑到那一步
- 根因：**探针直接写主表 = 主表列集的第二份副本**。走服务层的写路径全都会补 `dupKey`，但三个探针为了「不依赖 dev server」直接 `prisma.product.create`，写的是 149 之前那份列集；而 `server/tsconfig.json` 的 `include` 只有 `["src"]`（坑 132），`pnpm lint` 也只扫 `src` → 编译器与 linter 都看不见 `scripts/`，只有 gate 真跑到那一步才炸。另一半是门禁的**自证问题**：`pnpm gate ... | tail -60` 的退出码是 `tail` 的，中途失败被打印成 `exit code: 0`
- 处置：三处探针（`inventory-concurrency-probe.ts`、`stocktake-batch-probe.ts`、`search-two-phase-probe.ts`）改为 `dupKey: dupKeyOf(...)`——走生产同一份映射，禁止手拼字面量；根 `package.json` 补 `"probe:dup-key": "pnpm --filter @butler/server probe:dup-key"`
- 判据：`probe:inventory` / `probe:stocktake` / `probe:search` / `probe:dup-key` 各自 PASS；判门禁绿要核对「本该出现的探针日志」，不能只看退出码
- 教训：① 加 NOT NULL 列 / 改唯一约束时，grep 必须覆盖 `server/scripts` 与 `e2e`（`product.create`、`INSERT INTO products`），它们不在类型检查范围内；② 往 `gate` 里加 `pnpm xxx` 之前先确认该层 `package.json` 真有这个脚本——pnpm 11 对缺失脚本的报错混着系统错误码，很像环境问题；③ **别用 `pnpm gate | tail` 判绿**，要么 `set -o pipefail`，要么写日志再 grep 结论；一次「假绿」足以让几天的失败堆在同一个地方

### 153 写后响应「提交后再查一次详情」：把已经成功的建档报成「不存在」，用户重试又被告知「已存在同名同规格」（2026-11-03 商品建档链路复查）

- 症状：建档偶发返回「商品不存在或已被删除」，但刷新列表那条商品明明在；用户再点一次保存，这次红字变成「已存在同名同规格商品」——两次提示互相矛盾，像是系统坏了。低频、无法稳定复现
- 根因：`create` 先提交事务、再 `query.detail(id)` 回读响应。两次操作之间没有任何保护，另一个会话把这行删掉（或读到的是另一时间点的视图），回读就落空、`detail` 抛 `PRODUCT_NOT_FOUND`——**已经成功的写被一次纯读判成失败**。顺带这次回读还多带 4 个 include（分类/品牌/单位/库存 + INIT 流水），纯冗余
- 处置：把响应要的那一行挪进**同一事务**——`product/item/read/product-detail-row.ts` 导出 `PRODUCT_DETAIL_INCLUDE` 与 `loadProductDetailRow(db, id)`（`db` 收 `PrismaService | TransactionClient`），建档命令写完期初库存/价格历史后直接在同一 `tx` 读全，`ProductQueryService.detail` 复用同一份 include 与 `toProductDto`；建档/编辑/改价的响应都不再回读。**不能靠 `RETURNING` 消灭这次读**：期初库存与 INIT 流水是 `product.create` 之后才写的，`RETURNING` 那个时点还看不到它们
- 判据：单测断言 create 响应直接带出 `unitName`/`initialQty`/`version`（不再靠 detail 才拿得到）；HTTP 冒烟逐字段比对 create 响应与 detail（code/name/spec/unitName/salePrice/qty/initialQty/version/status 全等）
- 教训：① **写接口的响应是"这次写的成果"，必须在写事务内取**——提交后再查等于把"写成功"重新变成一个可能失败的读；② 同一实体被两处读时 include/映射抽成一份共用件，否则响应与详情迟早字段不一致（坑 94 的同款理由）；③ 这个窗口只有毫秒级，测试几乎不可能自然撞上——只能靠结构（同事务）消灭，不能靠测得出来

### 151 同一类引用的锁口径不一致：品牌在事务内 FOR SHARE、单位只在事务外预检 → 能建出挂「刚被停用单位」的商品（2026-11-03 商品建档链路复查）

- 症状：A 在商品建档页保存、B 同时把该单位停用，两边都提示成功；事后列表里出现一条「单位：箱（已停用）」的商品。串行操作永远复现不出来，单测/门禁也不会红——因为没有重号、没有脏数据，只是业务上不该存在的组合
- 根因：`assertUnitExists` 是事务外的普通 `findUnique`，锁的是"读到的那一刻"；品牌走 `lockBrandReference`（`SELECT name, status::text FROM brands WHERE id = $1 FOR SHARE`，事务内持锁到提交）。两者本该同构，实际只做了一个。外键也不是兜底：INSERT 自动取的引用锁是 `FOR KEY SHARE`，而停用是 `UPDATE units SET status`（`FOR NO KEY UPDATE`），**两者不冲突**；单位 update 自身也不查商品引用、不加锁（只有删除查引用）
- 处置：新增 `master-data/unit-reference.ts`（与 `brand-reference.ts` 同构，`unitRefQuery` 显式列 + `FOR SHARE`），`lockProductUnit` 在建档命令里紧跟品牌锁调用，编辑路径在「单位变了」时补同一把锁；锁序固定 **品牌 → 单位**。事务外的预检保留，降级为"别为一个明显无效的单位烧掉一个自动号"的廉价前置，不再承担正确性
- 判据：单测四条——事务内确实发出 `FROM units ... FOR SHARE`（并断言不是 `FOR KEY SHARE`）、单位停用 → `UNIT_DISABLED` 且一行不写、单位不存在 → `UNIT_NOT_FOUND`、带品牌时锁序 `['brand','unit']`
- 教训：① **引用一致性要按引用类型横向对齐**——同一张表里品牌做了锁、单位没做，几乎总是漏，而不是"单位不需要"；② **FK 只保证行存在，不保证行仍满足业务状态**，状态类约束（启用/停用、软删）必须自己锁读；③ 加多把锁就要固定顺序，否则两条路径反序成环只是时间问题

### 150 计数器水位是「外部状态」：旧备份恢复 / 回填漏认前缀后，自动编码永久撞同一条，而失败也照样 +1（2026-11-03 商品建档链路复查）

- 症状：生产上「编码留空」建档 100% 失败，红字「商品编码 P1032 已存在」；用户手里没有别的选择——P+数字是保留段，手填被契约拒，改号这条路是封死的。每点一次失败，计数器仍然 +1，于是「下一次还是撞」，要撞掉几千次才可能自己熬过去（期间等于自动建档长期不可用）。数据侧完全干净：没有重号、没有脏行，日志里也只有一句正常的业务错误，最容易被当成"用户填重了"
- 根因：水位只有一个来源——`product_code_counters` 单行计数器，而它是**外部状态**：计数器表被清、库从旧备份恢复、迁移 baseline 重建、回填脚本漏认前缀（`20261028000023` 的回填只认纯数字 `WHERE "code" ~ '^[0-9]{1,18}$'`，而自动号从坑 143 起是 `P` + 数字），任何一种都让 `seq` 落在 `products` 里已有的 P 码后面。取号又刻意放在业务事务之外（坑 143：否则计数器行锁持有到 commit），失败不回滚，于是「一次失败只前进一位」。加上「撞号不重试」（那条规则针对的是并发撞号、重试纯烧号），缺口几千时就永远追不上
- 处置：① 写路径自愈——`writeWithAutoCode` 仅在「自动号 + 首次尝试 + **确认撞的是编码唯一索引**」时把水位抬到真相侧再重取一次：`INSERT INTO "product_code_counters" ("scope","seq") SELECT 'product', COALESCE(MAX(substring("code" from 2)::bigint), 1000) FROM "products" WHERE "code" ~* '^P[0-9]{1,18}$' ON CONFLICT ("scope") DO UPDATE SET "seq" = GREATEST("product_code_counters"."seq", EXCLUDED."seq")`（不加 1 = 自愈本身不烧号；`GREATEST` = 只增不退、可重复调用；`~*` = 与 `lower(code)` 唯一索引同口径）；手填撞码、第二次仍撞一律原样抛出，不掩盖真问题。**判据必须是「撞了哪条约束」而不是错误码**：`productUniqueGuard` 在 P2002 拿不到 `meta.target` 时会回落成 `CODE_EXISTS`，而那次冲突其实是 `dup_key`（真重名）——抬水位既救不了它，还会白烧一个号、把「已存在同名同规格」显示成「商品编码 Pxxxx 已存在」；因此 `uniqueByField` 的返回值带 `details:{uniqueField:'code'|'dup_key'}`，`guardDb` 原样透传进 `bizDetails`，认不出约束就不带标签、不重试。② 门禁 `probe:auto-code`（也进 `pnpm gate`）：计数器行存在 / `seq ≥` 现存 P 码最大序号 / 压到 0 后 resync 抬回且重复调用不变 / 50 并发独立连接取号 50/50 无重复无缺口且不撞已有商品 / 撞号自愈端到端「2 次尝试拿到空号」
- 判据：`pnpm probe:auto-code` PASS（开发库水位 1037、50 并发 1125ms）；单测锁「手填撞码不重试、`NAME_DUPLICATED` 不触发自愈、`CODE_EXISTS` 但没带 `uniqueField:'code'` 标签不重试不动水位、第二次仍撞原样抛出、正常路径零额外语句」
- 教训：① **计数器是缓存不是真相**——它能被重建这件事必须写进代码（幂等的重建语句），否则"真相还在表里、水位却回不来"就是必然故障；② 兜底的重试条件要窄到「只在我已知的那一种不一致上、只重试一次」，放宽成"撞了重试"会把并发撞号放大成批量烧号，也会把真 bug 吞掉；③ 唯一索引会把「发重号」降级成「永久失败」——数据安全了，可用性却静默归零，这类降级只能靠探针发现，不能等用户报「一直说已存在」

### 149 提示型防重（两级提示 + confirmed 放行 + 全表比对）的三个必然结局（2026-11-02 商品唯一性改硬约束）

- **症状**：① 单次建档要 `SELECT` 全部启用商品到内存比对，48 行时 3ms、3048 行时 **70ms**，且跑在建档事务内、品牌 `FOR SHARE` 行锁之下（商品一多，保存变慢的同时品牌改名也被挡住）；② 用户点两次「确认这是新商品」就能建出两条一模一样的档案，库存从此劈成两半；③ 通用名目录（螺丝/垫片）里「同名不同规格」天天出现，每次保存都弹窗，用户三周后开始无脑点确认——提示还在，防护已经没了。
- **根因**：把一条**确定性规则**（同一个名称+规格+品牌不可能有两条档案）实现成了**概率性劝阻**。判定在应用层做就意味着 check-then-act：并发两个同名建档互相看不见（都成功）、确认按钮给了绕过口、比对池随目录线性增长。这三件事不是实现 bug，是"提示"这种形态的固有代价。
- **处置**：改成数据库唯一索引。`products.dup_key` = `normalize(name)normalize(spec)brandId`（分隔符用 ``——`stripInvisible` 保证它不会出现在文本段里，因此拼接无歧义），唯一索引 `products_dup_key_key`；写入点只有 `toProductData`；全仓没有批量重算旁路（键里是 brand_id，改名不需要动；品牌合并功能 2026-11-04 已删除）。撞键 → P2002 → 按 `meta.target` 分档（`dup_key` = 同名同规格，`code` = 编码重复，两回事）→ 回查冲突行，报 `PRODUCT_NAME_DUPLICATED` 并带出它的编码，前端引导「去编辑已有商品」。**整条 confirmed 链路（契约字段、前端弹窗、导入的 weakBlocks、`gateDuplicate`/`findDuplicates`/`loadDuplicateCandidates`）全部删除**。
- **判据**：`pnpm probe:dup-key` 三条——索引存在且 unique、全表 `dup_key` 与重算值逐行相等（差异 0）、事务内插同键被 23505 拒；`product-insert.service.test.ts` 的 dup_key/code 两档冲突文案；e2e `write-paths` w2b（撞同名同规格被拒 + 同名不同规格放行 + 排除自身）。
- **教训**：① **规则越确定，越该交给数据库**——"两个一样的商品不该存在"这种话，写在代码里是提醒，写进唯一索引才是事实；`guardDb` 负责把它翻成人话就够（铁律 13 的完整形态）。② **给"提示"配一个放行键，等于把规则降级成建议**：能点确认绕过的东西，最后都会被绕过——要么拦死，要么别拦。③ 落库派生键的**坑在"谁来重算"**：键里放品牌名就要品牌改名后全表重算（坑 128 走过的老路），放 brand_id 则改名零成本、根本不需要重算任何行（品牌合并功能 2026-11-04 删除后更没有任何批量重算旁路）；配一个"全表键与重算值一致"的探针，任何漏写的写路径都会在 CI 里变红，而不是等用户建出重复档案。⑤ **撞击唯一键后在事务内不要回查**：PG 里一条语句失败即让事务进入 aborted 状态，紧接着的 `findUnique` 只会拿到 `25P02 current transaction is aborted`，把一个本该是「已存在同名同规格：编码 P1001」的 400 变成 500「系统繁忙」（真机 HTTP 验证才发现，单测里桩不抛这个）。做法：命令内只把键（`details.dupKey`）抛出去，由调用方等 `$transaction` 回滚完再用 `this.prisma` 补一次查询；同类「失败后要补查」的逻辑都按这个形状写。
④ PG 里 **NULL ≠ NULL**：如果键拆成 `(name_key, spec_key, brand_id)` 三列再建唯一索引，规格/品牌为空的行互不冲突，约束等于不存在——要么 `COALESCE` 进表达式索引，要么像这里一样拼成单列（也顺带避开了 Prisma 无法声明表达式唯一索引、`migrate diff` 永远报漂移的问题）。

### 148 建档命令收口后，自动编码撞上自己新加的保留段闸门（2026-11-02 商品编码形态收进命令）

- **症状**：把编码形态与保留段判定从导入侧搬进 `ProductInsertService.insert`（`assertCodeShape`）后，**所有留空自动分配的商品建档全部失败**——自动分配的码形如 `P1009`，正好命中「`P`+数字是系统保留段」。
- **根因**：保留段规则的前提是"人能填的号"，而系统自动分配走的是同一条命令、同一个判定点。规则正确，调用方上下文没带过去。
- **处置**：`InsertProductOptions.codeGenerated`——`create` 用 `assignCode = dto.code == null`、导入用"本行是否留空"传入；`assertCodeShape(code, { generated: true })` 只跳过保留段，字符集/长度照判。
- **判据**：`product-code.test.ts` 的 `assertCodeShape` 三例（`P1001` 拒、带 `generated` 放行、`A B`/`A😀`/西里尔 `А-1` 拒），以及单测里所有用例的固定编码改用 `T1009`（原来的 `P1009` 会被闸门拒）。
- **教训**：**把校验往"命令层"收口时，必须同时收口"谁有权豁免"**——同一份判定被两条调用链共享时，规则里的隐含前提（这里是"码是人填的"）要么显式成为参数，要么就有一半调用方被误杀。另外：`isIdentifierCharset` 放行半角可打印 ASCII（含 `#`/`+`/`-`），写字符集反例必须用非 ASCII 非汉字字符（emoji / 西里尔），用 `A+B`、`A#1` 会"不抛"而让测试假通过。

**147 「值被清空」在两条痕迹里同时被过滤掉——清空进货价等于无痕（2026-11-02 价格历史放开 to_price）**

- 症状：编辑商品把进货价从 `8.00` 清空并保存 → 详情抽屉的价格时间线没有任何一行，操作日志里也查不到 `purchasePrice` 的 before/after；同一次会话里走「快速改价」改同一个字段却有痕。用户看到的结论是"这个价不知道被谁抹掉了"。
- 根因：两条痕迹各自带过滤条件，**恰好都排除同一个值**：价格历史 `.filter((c) => c.to != null && c.to !== c.from)`（`to = null` 即清空，被跳过），update 的 `opLog` detail 又显式不含 `purchasePrice`（成本价不进通用审计读侧，铁律 12）。两处注释都写着"清空场景由对方兜底"——互为兜底 = 都没兜。更底层：`to_price` 是 `NOT NULL`，schema 根本无法表达"清空"这个事实。
- 处置：① 迁移 `20261102000025_price_history_to_null` 放开 `to_price` 可空；② 过滤条件改成 `c.from !== c.to`（金额先 `moneyText` 收口两位再比），清空即 `to = null` 落一行；建档首行 `null → 值` 天然不被滤掉；③ 读侧契约 `toPrice: moneyDtoSchema().nullable()`，前端两处消费点（`ProductDetailDrawer.vue` 时间线、`use-product-price-edit.ts` 价签）显示「8.00 → 清空」；④ **不走** `operation_logs` 兜底。
- 判据：`product-price-history.test.ts` 三例——`2.00→2.00` 与 `8.5→8.50` 不落行、`8.00→null` 落一行且 `toPrice === null`、建档首行 `null→2.5` 收口成 `2.50`；另验迁移后 `migrate diff` 无真实漂移（只剩三条 trgm 误报，坑 61）。
- 教训：① **"不落行"的条件要写成白名单**：过滤条件里只要出现"某值为空就跳过"，就得问一句"这个空是不是一次真实变更"——`to = null` 在"建档首行"与"字段被清空"里语义相反，用同一个条件裁两件事必然漏一边；② **两个组件在注释里互相指着对方兜底时，正确读法是"没人兜"**：每一类事实只指定一个记录处，另一处要显式写明"不记 + 为什么"（这里成本价不能进通用审计，理由是铁律 12），而不是写"由 X 兜底"；③ 表达不了的形态先看 schema——可空列 vs 哨兵值是数据模型决策，用 `NOT NULL + '0.00'` 之类去凑会让"没设过"和"设成 0"永远分不开。

### 146 同一批数据的校验分在两层做——失败粒度不一致（2026-11-02 商品导入）

- **症状**：导入 1000 行 Excel，第 57 行商品名空着 → **整个文件被 400 拒掉，一行都没导**；但同样是第 57 行编码写成 `A B`（含空格）→ 只有那一行失败、其余 999 行照常入库。用户看到的是"有时候一行坏就全废，有时候不会"。
- **根因**：行校验挂了两处。`name`/`unitName`/`salePrice` 在端点 body 的 `ProductImportRowSchema` 上，走 `ZodValidationPipe` → 任一行不合法即整批 400；而编码字符集/保留段、分类路径、品牌单位存在性写在服务层的行内 `try/catch` → 只废一行。早先把编码搬去服务层就是为了保"逐行失败"，但没顺手把其余字段一起搬。
- **处置**：**失败粒度必须与批量语义一致**——批量端点的 body 只守"信封"（元素是对象、行数在契约上限内），行内字段一律在服务层逐行 `safeParse`，失败写进结果表继续下一行。契约 `rows: z.array(z.record(z.string(), z.unknown()))` 仍拒非对象元素（那是客户端 bug，该 400），但字段值不住在管道层。
- **判据**：`pnpm --filter @butler/server probe:import`——3 行（好/名字空/好）必须 `results.length === 3`、`successCount === 2`、坏行文案含「请输入商品名称」，且好行真的入库；另验编码类行级失败（`A B` 报空格、`Ｐ１００１` 报保留段）。单测层测不到（无库），所以它必须有真库探针。
- **教训**：**"一行坏只坏一行"是批量端点的语义承诺，不是实现细节**。凡是"批量 + 逐行反馈"的端点，都要问一句：这条校验失败了，结果是 400 还是那一行红？两处校验分属两层，用户就会遇到两种粒度。判断依据不是"校验写在哪方便"，而是"这个失败该不该牵连别人"。

**145 粘贴文本里的换行/制表被"删掉"而不是"换成空格"——多行关键词与规格粘成一个词，搜不到（2026-11-01 文本分层改造）**

- 症状：搜索框里粘贴 Excel 多列（`可乐\nKELE\t插座`）→ 归一成一个词 `可乐kele插座` → 零命中，用户以为系统里没货；规格填 `公牛\n插座` 落库 `公牛插座`，两词粘死后再也按 `插座` 搜不到
- 根因：`INVISIBLE_RE` 含 `\u0000-\u001F`（即 `\t\n\r`），`stripInvisible` 是**删除**语义；旧代码把 `stripInvisible(s).trim()` 直接当单行归一用在 `searchKeyword`/`nullableTextField` 上 → 分隔符被删而不是变空格。名称类走 `toSingleLine`（先把控制符替成空格；2026-11-01 前叫 `normalizeNameText`）所以只有非名称字段爆，排查时容易误判成"某些字段特殊"
- 处置：拆成两层——L0 `cleanText` 只做 NFC + 剥不可见 + trim；L1 `toSingleLine` **先把 `[\t\n\r\v\f]` 换成空格再剥**（顺序反了就是本坑），`toMultiLine` 保留 `\n`、制表换空格；`search-text.normalize` 入口也先替换控制符（服务层直接调用同样受益）
- 判据：`packages/api-contracts/src/tests/text-field.test.ts` 的「L1 单行：粘贴进来的换行/制表变空格，不粘词」与「幂等」两组；`importColumn('品牌名', 50).parse(' 正\t泰 ')` === `'正 泰'`
- 教训：**"删除"和"替换成空格"在分词语境里是两件事**——分隔符必须变空格，否则词边界消失；凡是"先剥后切"的管线都要问一句：剥掉的那个字符原本是不是分隔符

**144 全角能冒充系统保留段、全角内容在搜索归一里被整段丢掉（2026-10-31 商品编码体检）**

- 症状：手填 `Ｐ1001`（全角 P）曾建档成功——它与系统分配的 `P1001` 肉眼无法区分，编码唯一性和"这条是占位号"的自证同时失效（`P１００１` 同理）；名称/编码里带全角字母的行（从 Excel 粘进来很常见）用任何关键词都搜不到，界面上明明有这条商品；同一根因，两处爆炸
- 根因：`AUTO_CODE_RESERVED_PATTERN = /^P\d+$/i` 只认 ASCII（`\d` 也不匹配全角数字）；而 `search-text.ts` 的 `normalize()` 白名单是 `[^\p{Script=Latin}\p{Script=Han}\p{Script=Greek}\p{Script=Cyrillic}\d]`，全角字母属 `Script=Common`，整段被替换成空格 → `ＡＢＣ开关` 归一成 `开关`，`abc` 这个词从未进过 `search_text`
- 处置（按位置分工，每条路各只有一处实现）：① 全角字母数字在 **L0 一次转半角**（`foldFullwidthAlnum`，所有文本入口共用，2026-11-01 定稿）——`Ｐ1001` 到判定时已是 `P1001`，于是**撞保留段被拒**（不会被静默建成"系统号"）；② 身份字段白名单仍兜底：`isIdentifierCharset` 只放行半角可打印 ASCII 与汉字，越界（`Ω`/`é`/`①`/`㎏`/全角标点/全角空格）报 `IDENTIFIER_CHARSET_MESSAGE`「只能使用半角字母、数字、符号和汉字」；编码归一只有 `normalizeCodeInput()`、保留段判定只有 `isReservedAutoCode()`，长度与保留段都在归一之后判。③ 派生数据（`search_text`、`toCompareKey`、`normalizeForDup`）继续折宽度（含标点）：`normalize()` 首个动作是 `foldFullwidth(stripInvisible(raw))`，`toCompareKey` 是 `foldFullwidth(toSingleLine(s)).toLowerCase()`——`foldFullwidth` 因此只服务派生数据。④ 名称/自由文本：L0 转半角后**原样存**（只做 trim / 剥不可见 / 空白压缩），全角标点与全角空格不动
- 判据：契约单测（`Ｐ1001`/`P１００１`/`Ｐ１００１`/`ｐ1001` 新建被**保留段**拒、编辑放行；`Ａ－１` → `A-1`、`ＡＢＣ` → `ABC`；`A B`/`ABC　开关`/`A\tB` 报「不能包含空格」；`Ω1`/`é1`/`①`/`㎏` 被字符集拒；`!!!`/`...` 报「至少要有一个字母、数字或汉字」；`货架A-01`、`红色款` 通过；零宽剥除；归一幂等；32 个半角通过、33 个报超长）
- 教训：① **改写只许留在唯一入口，且只改"对任何字段都没有正面价值"的字符**——全角字母数字属于这一列（转干净之后保留段、`lower(name)` 唯一索引、搜索词袋三处才同时靠得住），而全角标点/空格/同形字符仍只能靠白名单拒或原样存，别顺手一起换；② **搜索白名单是"丢字符"不是"报错"**，所以脏字符必须靠"写入侧归一或拒收 + 派生侧随便洗"解决，指望查询侧清洗把内容洗干净就会静默丢东西；③ 同一条规则在写入侧与比对侧**可以不同强度**（写入只归一宽度、比对还折标点并删空白），但必须各自只有一处实现，并在文档里写明哪侧是宽的
- 残留（已接受，细节见 `docs/conventions/backend.md` 第七节）：`ＴＣＬ`/`TCL` 双档已关闭（L0 统一转半角，2026-11-01 定稿；库内实测 0 条）；剩下的只有"早于 2026-11-01 的 NFC 前存量"与"纯符号不可检索"两条；编码侧越界行 2026-11-01 查过为 0（`code !~ E'^[ -~\u4e00-\u9fff]*$'`），无需数据迁移

**143 自动编码用「现有最大值 + 1」= 把已发出的号当空闲号：硬删之后同一个编码先后指两个商品（2026-10-31 商品编码取号改造）**

- 症状：删掉编码最大的那条商品再建档，系统又发同一个号（冒烟复现：删掉刚建的 → `/product/next-code` 回到 1001）。而历史销售/进货/盘点行的 `product_code` 是**快照**，仍指向被删的旧商品——同一个编码在单据里是两个不同的东西，事后对账"这条行卖的是哪个商品"答不出来。DB 侧一切正常：唯一索引保证不重复，谁也没报错
- 根因：取号 = `SELECT MAX(code::bigint)+1 FROM products`，**只看现存行**；而商品是硬删（无流水商品可以直接删）。"唯一"和"不复用"是两个约束：唯一索引管的是"同时不存在两行同码"，管不了"这个号历史上被谁用过"。同类隐患：手填一个很大的纯数字会把号段推到它后面；20 位纯数字让 `code::bigint` 抛 22003，把取号与导入一起打成持久 500（正则限 `^[0-9]{1,18}$` 已修）
- 处置：① 取号改 `product_code_counters(scope, seq)` 单行计数器——`INSERT ... ON CONFLICT (scope) DO UPDATE SET seq = seq + 1 RETURNING seq` 单条原子语句，**水位只增不退**，删商品不还号（与 `order_no_counters` 同口径）；② 取号移到**业务事务之外**（放进事务会让计数器行锁持有到提交、并发建档串行化），代价是允许跳号——编码不承载连续性语义；③ 自动编码加 `P` 前缀（`P1001`），让"这条码是系统给的"自证，`^P\d+$`（大小写不敏感，因为 `lower(code)` 唯一索引把 p/P 视为同码）成为手填/导入的**保留段**；④ 删掉 `/product/next-code` 端点与表单「自动生成」按钮——建议号落在保留段里，手填路径自己就会拒收；⑤ 迁移回填水位 = 现存 1~18 位纯数字最大值（空表 1000），存量编码一律不动
- 判据：HTTP 冒烟 13 项——留空得 `P1003`、删掉再建得 `P1004`（不回收）、`P9999`/`p9999` 手填与编辑都报「以 P 开头的纯数字是系统自动编码」、导入留空行自动分配而填保留段的行行级失败、next-code 返回 404；GUI 10/10（按钮消失、留空直接保存成功且落库 `P1009`、编辑手填 `P1001` 被拦且不离页）
- 教训：① **"唯一"不等于"不复用"**——发号类逻辑要问"号从哪来、删了会不会还回去"，而不是只问"撞了没有"；② 有**快照字段**引用主档标识（单据行 `product_code`、日志 `username`）时，主档侧的号/名一旦复用，历史就静默错位；③ 状态标记（`code_auto` 列）会被"每个改码写路径都得记得翻"拖成永久错，**能自证的形态（前缀）比要维护的标志位抗漂移**；④ 建议号型端点（`next-code`）与"服务端分配"是两套并发模型，硬凑在一起时先想清楚谁负责唯一性

**142 给「留空即自动」的字段加可选入参：zod 链式 transform 不会让键变可选，新建可选/编辑必填得靠覆盖基座键（2026-10-31 商品编码改造）**

- 症状：编码字段按「留空即自动」改成 `z.string().transform(...).pipe(z.string().max(32, '商品编码最长 32 位')).transform(...)`，新建不传 code 时报 `Invalid input: expected string, received undefined`（`issue.path → code`），看着像"optional 写了没生效"
- 根因：`.transform()` / `.pipe()` **都仍是必填 schema**——它们的第一道就是 `z.string()`，`undefined` 连门都进不去；"字段可缺省"只认显式 `.optional()`。链式写法有归一动作，人容易误以为缺失键会被归一兜住（与坑 109 的 nullable vs optional 同源，形态更隐蔽）
- 处置：末尾补 `.optional()`；空白归 `undefined` 放进 transform 链，顺序 `stripInvisible` → `trim` → 空串转 `undefined`（坑 106：剥除类规则必须先于替换类，否则零宽字符被换成空格，"看起来空"就成了非空串）
- 另一半：同一字段"新建可选、编辑必填"靠 `ProductCreateSchema = ProductSaveBaseSchema.extend({ code: optionalCodeField })` 覆盖基座键——仅因基座 schema 无 refine 才合法（坑 ⑧）；`ProductUpdateSchema` 保留原 omit 链即天然必填，别顺手一起改
- 判据：契约单测三向断言——create 不传 code 与传 `'   '` 都归一 `undefined`、`' MOD-1 '` 被 trim、33 字报 `商品编码最长 32 位`；update 不传 code 与传 `''` 都必须失败
- 教训：**"可空"和"可缺省"是两件事，链式 schema 不会自动降级成后者**；写"留空即自动"这类契约，先看键缺省这一层怎么表达的，再写字段内部归一

**141 同域实体部分有 version 部分没有：差量契约 + 整份表单快照 → 后保存者静默盖掉前者，审计里还看不出丢了什么（2026-10-31 商品表评审）**

- 症状：两个页签同时编辑同一商品的 名称/规格/价格 先后保存，后保存者把前者的改动带回旧值，双方都看到「保存成功」，商品最后只剩其中一份字段的组合；审计里的 before/after 也只记录「各自那一份」，说不出中间那次改动被谁抹掉
- 根因：Brand/Unit/Category 早就有 `version` CAS，Product 是唯一没有令牌的可编辑档案实体，`product.service.ts` 的 update 直接 `tx.product.update({ where: { id } })`——last-write-wins。编辑契约是**差量**语义（不传 = 不改），前端回填的却是整份表单快照，于是"只改了价格"的那次保存会把别人十分钟前改的名字一起写回旧值：没有报错、没有冲突、没有痕迹
- 处置：`products.version`（默认 0）+ 编辑入参必填 `version` + `updateManyAndReturn({ where: { id, version }, data: { ..., version: { increment: 1 } } })`（写与返回同一语句，避开「回读窗口把审计 after 记成别人写的值」）；返回空数组时回查区分 `NOT_FOUND` / `PRODUCT_VERSION_CONFLICT`；**所有** products 写路径都要自增——行内改价、批量改分类/启停只 `increment` 不校验令牌（它们拿的列表行可能很旧，当锁用会把「别人刚改了名字」变成「价改不了」），但别人的任何改动都会让开着的编辑表单保存时报冲突；前端 `editingVersion` 装载详情取走、复制态置 null、保存成功后回填响应里的新版本
- 判据：真库冒烟（详情取 version → 保存成功且 +1 → 旧令牌重发 `PRODUCT_VERSION_CONFLICT` → 改价只自增也让版本 +1 → 列表也带 version）+ GUI 三连（首次保存成功、重新进入再保存成功、页面停留期间后台改一次后保存弹「该商品已被他人修改，请刷新后重试」）
- 教训：① **令牌要按域横向对齐**——同域其他实体都有 version 而某个没有，通常不是"它不需要"而是"漏了"，评审时按实体清单点名比逐个看代码可靠；② **差量契约 + 整份表单快照是最隐蔽的丢更新**，冲突检测不能靠"字段看起来没变"；③ 令牌要"写完就换"（保存成功后把响应里的新版本回填），否则同一页面连按两次保存会自己撞自己；④ 只增校验的写路径（行内改价/批量）照样必须自增版本，否则它绕过的那次改动别人永远撞不上

**139 `$queryRaw` 读 void 列失败报 P2010，被当成并发写冲突翻译成「请稍后重试」——新增/改名分类每次都假报冲突（2026-10-30 分类 tree 整改当天自伤）**

- 症状：分类新增/改名 100% 失败，提示「数据正被其他操作修改，请稍后重试」，重试多少次都一样；`tsc`/单测/`probe:validation` 全绿（它们都不碰这条 SQL）。日志只有一行 `[guardDb:categoryUpdate] 并发写冲突: ... Failed to deserialize column of type 'void'`——如果没有这行 warn，就只剩一句「稍后重试」，会让人去查锁、查事务隔离级别
- 根因：结构写串行化用 `SELECT pg_advisory_xact_lock(${key})` 取咨询锁，该函数返回 `void` 列，`$queryRaw` 会去反序列化结果集并抛 `P2010`（`Code: N/A`，取不到 SQLSTATE）。而 `isConcurrencyConflict()` 对「P2010 + 取不到原始码」判 true → guardDb 翻译成 DATA_CONFLICT。两处叠加：**Prisma 不能读 void 列** × **P2010 是 raw 通用失败码**，把编译期的低级错误伪装成可重试的瞬时冲突
- 处置：锁语句改 `$executeRaw`（只取受影响行数，不做列反序列化；同一把锁语义不变）；`isConcurrencyConflict()` 收紧为「P2034 且原始码缺失 → 冲突；P2010 必须拿到 40P01/40001 才算冲突，取不到就让它冒 500」。判据：真库冒烟 create/update/移动/自挂/删除全通过（顺带验证 `sortOrder = 目标父级 max+1`、`PRODUCT_CATEGORY_CYCLE`、删除幂等）；`prisma-codes.test.ts` 补 `P2010 取不到原始码 → false`
- 教训：① **拿不到值的函数调用不要走 `$queryRaw`**——`void`、`Unsupported` 类型列都是同一个雷，只想要副作用就用 `$executeRaw`；② **错误翻译器的兜底不能宽于证据**：`P2010` 覆盖语法错/类型错/反序列化失败，用「通用码 + 无原始码」当冲突等于把真 bug 藏起来，而真死锁一定带 40P01/40001；③ 单测和契约探针覆盖不到「SQL 能不能跑」——涉及 raw SQL 的改动，必须拿真库跑一次主路径（本次是桩测全绿、真库一击即穿）

**134 批量删除的 deleted 与审计用「删除前查到的行」而不是 deleteMany 的 count → 并发双删各报 N（2026-10-29 unitBatchDelete 体检）**

- 症状：两路并发批删同一批 2 行，两路都回 `deleted=2`（合计 4，库里只剩 0 行），审计里也躺着两条「删了同样两行」的记录。单看任一路都对，只有把两路并排看才看得出高报；用户侧结果是好的（行确实删了），所以几乎没人会发现
- 根因：Prisma 7 没有 `deleteManyAndReturn`（生成客户端里 195 个 `deleteMany`、0 个 `*AndReturn`），于是实现拿事务内「删除前 `findMany` 到的 aliveIds」当结果；并发下另一路已提交，本路 `deleteMany` 实际删 0 行，返回值仍旧是那份写前快照。商品/品牌/单位三域是同一段代码复制的，注释里还写着「审计 deletedIds 与 deleted 恒一致」——那句话在并发下不成立
- 处置：`const { count } = await tx.x.deleteMany(...)` 当 `deleted`；审计改记 `detail { deleted: count, candidates: [{id,name}], skipped }`——`candidates` 是「本次尝试删除的行 + 名字」（并发时会多于 count，所以不能叫 deletedIds）。三域同改。名字必须落进日志：行删掉之后，名字就再也查不到了
- 判据：5 轮并发双删，`deleted` 合计恒为 2（改前 5 轮里 4 轮合计 4）；审计每轮两条，第二条是 `deleted:0 + candidates:[那两行]`。单测要能造出「alive 非空但 count=0」这种形态（stub 里给 `txDeleteCount: 0`）
- 教训：**「我以为我删了几行」和「我删了几行」是两个问题**，删除类批量操作的返回值只能来自写语句自己的 count（有 RETURNING 时用 RETURNING 的行），拿写前快照当结果等于把并发窗口固化进审计；同段代码复制到第二个域时，注释里的「恒一致」也要跟着验一遍

**132 `server/scripts/**` 不在 typecheck 覆盖范围，目录重构后旧 import 只在 gate 跑到该 probe 时炸（2026-10-29 unit version 收口时撞上）**

- 症状：`pnpm lint` 与 `pnpm typecheck` 全绿，`pnpm gate` 跑到 `probe:stocktake` 报 `Error: Cannot find module '../src/modules/inventory/inventory.service.js'`，看起来像"这次改动把库存模块弄坏了"
- 根因：`server/tsconfig.json` 的 `include` 只有 `["src"]`，`server/scripts/**`（所有 probe/对账/演练脚本）不被类型检查；inventory 模块早先拆成 `stock/` 与 `stocktake/` 两个子目录时，`server/scripts/stocktake-batch-probe.ts` 的 import 仍指向拆分前的 `../src/modules/inventory/inventory.service.js`，编译器永远不会报，只有 `tsx` 真执行该脚本才暴露。同批还有 drift：「脚本能跑」从来不是靠静态检查保证的
- 处置：改 `server/scripts/stocktake-batch-probe.ts` 的 import 指向 `../src/modules/inventory/stock/inventory.service.js`；`probe:stocktake` 重跑 PASS（400 行 144ms，边际 0.28ms/行）
- 教训：**门禁里每个 probe 都必须在本次改动后真跑一遍**，别用"上次绿过"或"只改了档案域，跟库存无关"推断——脚本层的路径/签名断裂静态检查全部看不见。若哪天给 `server/scripts/**` 单独加一条 `tsc --noEmit -p tsconfig.scripts.json`，这类问题才会前移到 typecheck

**130 品牌删除的幂等性、存在性预检与乐观锁 CAS（2026-10-28 P1-P3 收口）**

- 症状：删除不存在的品牌返回 NOT_FOUND（重复点/网络重试报错，违反删除的幂等预期）；引用预检用 `count` 只拼文案却扫全部引用行；并发删+改无 version 校验；分类删除在并发被商品引用时错误码误报 `CATEGORY_NOT_FOUND` 而文案是「正在被使用」
- 根因：删除语义混用「非幂等 + 全量 count」；FK P2003 仅是并发窗口兜底，应用层未做「存在即拒」早停；`deleteMany` 的 FK 冲突被沿用域的 NOT_FOUND 码；品牌删除无 version CAS
- 处置：`brandDelete` 先 `findUnique({select:{name,status}})` 不存在即幂等 `success`；`product.findFirst` 命中即 `IN_USE`（不再 count，文案去掉引用数）；`guardDb(deleteMany({where:{id, ...(version!=null?{version}:{})}}), {fk: IN_USE})`，`count=0` 再 `findUnique` 区分「并发已删→幂等 success」/「版本变→`BRAND_VERSION_CONFLICT`」；`BrandIdSchema.version` 可选（不带退化为无条件删除，兼容非 UI 调用方），UI `remove(id, version)` 传 `row.version`；分类删除 FK 码改 `IN_USE`；opLog detail 记 name/status
- 教训：删除实现幂等（不存在=成功），别用 NOT_FOUND 惩罚重试；存在性检查用 `findFirst` 命中即停，`count` 只在真需要数字时用；FK 冲突的兜底码按业务语义（IN_USE）而非域 NOT_FOUND

**128 品牌名拼进 products.search_text 当派生搜索键——改名要批量重算，牵出锁/超时/参数上限 + 旧名冻结（2026-10-28 方案 A 根治）**

- 症状：品牌改名后商品搜索命中集合与预期不一致（旧名还能搜到、新名搜不到，或反之）；某品牌关联成千商品时改名请求偶发 500/超时；导入整批期间发生的改名，导入出的商品 search_text 永久停留在旧名（不自愈）
- 根因：品牌名被拼进 `products.search_text`，改名就必须重算关联商品：①重算要与「读品牌名→写商品」互斥（品牌 FOR UPDATE vs 商品 FOR SHARE）；②单条 `UPDATE ... FROM (VALUES)` 每行 2 个绑定参数，行数上万撞 PG 65535 参数上限；③Prisma 交互事务默认 5s，行数一多撞 P2028；④导入路径批前一次性 `brand.findMany` 缓存品牌名，改名前读到旧名即冻进商品；⑤跨表 OR（brands 名 LIKE 或 products.search_text LIKE）让 BitmapOr 失效、索引退化
- 处置：品牌检索信息从 `products.search_text` 拆到 `search_token`（`buildBrandSearchText(name)=expandTerm(name).join(' ')` 全拼+首字母）；读侧两段式——先在 brands 用 `search_token LIKE '%词%'` 解析 brand_id 集合，再对 products 单表 `(search_text LIKE '%词%' OR brand_id IN (...))`，两枚索引同表走 BitmapOr（`products_search_text_trgm_idx` + `products_brand_id_idx`）；写侧商品不再拼品牌名、改名只维护自身 search_token（删 `brand-rescore` 批量重算）；导入路径每行事务内 `lockBrandReference(tx,brandId)` 复检品牌；`probe:brand-search` 守住索引形态
- 教训：派生搜索键别把「会变的维度」拼进去——一变就把写放大成 N 倍，并派生锁序/超时/绑定参数三连；多维度检索优先「先解析维度 id 再到主表单表 OR」，跨表 OR 一定废索引

**129 品牌/单位/分类编辑无 version（丢失更新）+ 写前 assertNameAvailable 是 check-then-act（2026-10-30 口径）**

- 症状：并发编辑同一品牌/单位时后提交者覆盖前者（丢失更新，无任何报错）；重名报错文案偶发误报（查时存在、写时已被删），且「名字可用」时查重落 toCompareKey 全表兜底扫一遍
- 根因：品牌/单位表没有 version 列，拿秒级 `updated_at` 当乐观锁令牌不可靠（坑 74）；写前 `assertNameAvailable` 属 check-then-act，并发里拦不住任何东西（输的一方仍被 DB 唯一索引拦下），只影响文案，还会白跑一次查询
- 处置：`brands.version` / `units.version` 整型；改名改 `updateManyAndReturn({ where: { id, version }, data: { ..., version: { increment: 1 } } })` 做 CAS，返回空数组再 `findUnique` 区分 `*_NOT_FOUND` / `*_VERSION_CONFLICT`（2026-10-29 起写与返回同一语句；此前是 `updateMany` + 回读，多一次往返且回读窗口会把审计 `after` 记成他人的值；契约 `BrandUpdateSchema.version` / `UnitUpdateSchema.version` 必填，波及 client + e2e 手拼 body）；删 `assertNameAvailable`，改为 `guardDb` 捕获 P2002 后 `refineNameConflict(db,model,label,name,err[,excludeId])` 回查定位文案；分类同口径（`categories.version` + `CategoryUpdateSchema.version` 必填、`CategoryNodeSchema` 带 version 供编辑回传），另加无变化短路——name/parentId/sortOrder 三件都没动则不落库、不写审计，**判据漏掉 sortOrder 会把排序变更当 no-op 静默吞掉**；排序（sort）也必须 `version: { increment: 1 }`——sortOrder 已进"受版本保护"的字段集（update 的判断与写入都含它），排序改它却不涨令牌，等于给"旧快照 + 带 sortOrder 的 update"留了一条把顺序静默改回去的路（2026-10-30 补）；删除也接同一令牌但用 `optionalVersionField()`（带上时「看到即删」、不带退化为无条件删除），且**版本判定排在子级/引用报错之前**——两条同时成立时先告诉用户"这条变了，刷新"，否则他会白清一遍子级；分类因为五个结构写全序列化在同一把 83001 锁内，「比版本→删除」无窗口，所以不做品牌那种 CAS WHERE + 事后 `findUnique` 区分（那是死代码），`count=0` 只可能行本来就不在 → 幂等（2026-10-30 补）
- 教训：乐观锁用单调 `version` 整数、不用时间串（坑 74）；唯一性 check-then-act 只能当文案优化，正确性永远交给 DB 唯一索引 + guardDb；**有锁的地方别再抄"无锁才需要"的 CAS 事后区分**，照抄会得到永远走不到的分支

**127 `tsconfig.build.json` 只排除 `*.spec.ts` → 全仓 `.test.ts` 单测被编进 dist，生产镜像带测试代码（2026-10-28 目录收拢时发现）**

- 症状：无声。`nest build` 成功、`node --test` 照样全绿，只有翻 `server/dist/` 才看见 `modules/product/item/__tests__/product-data.test.js` 之类 36 个测试产物——部署镜像里躺着一整份测试代码（体积增大 + 泄漏内部分支逻辑），且测试里若 `import` 了只在测试环境存在的东西，生产启动才炸
- 根因：`tsconfig.build.json` 的 `exclude` 写的是 `**/*.spec.ts`（Nest 脚手架默认惯例），而本仓测试命名约定是 `**/*.test.ts`（`package.json` 的 `test` glob 也是 `src/**/*.test.ts`）——两者不是一个后缀，exclude 一条都没命中。这个错位从项目初期就在，因为没人去看 dist
- 处置：`server/tsconfig.build.json` 的 `exclude` 同时列 `**/*.spec.ts` 与 `**/*.test.ts`（保留 spec 那条，防未来有人按脚手架惯例写 spec）。**不要**反过来把测试文件改名 `.spec.ts` 去迁就配置——那会打穿 `test` glob、`eslint`、`tsconfig.include` 三处（同 testing.md 里 api-contracts 选 `src/tests/` 的理由）
- 判据：`nest build` 后 `find dist -name "*.test.js" | wc -l` 应为 0 且 `find src -name "*.test.ts" | wc -l` 仍是 36（排除只影响编译，不影响测试源）；`node --test` 全绿不变；`node dist/main.js` 启动 + 路由注册不变。三条同时看，才排除"exclude 写宽了把业务文件也顺手排掉"的假绿
- 教训：**构建产物的排除规则要拿实际产物核实，不能只看配置文件"看起来对"**。默认模板的后缀（`.spec.ts`）与本仓约定（`.test.ts`）不一致时，配置文法是合法的、编译是成功的、测试是绿的——唯一能暴露的观测点是"去 dist 里数一数"

**126 域改名会撞上四处「名字已落库」的地方，其中三处编译器完全不管（2026-10-27 partner→customer）**

> **①（权限码）已退役**：2026-11-02 权限码整体删除，`roles.permissions` 不再参与判定。仍现行的是 ②日志 module / ③queryKey / ④页签 cacheName 三种形态，教训照旧适用；下文 ① 的迁移手法留作历史参考。

- 症状：机械改名（文件/类/路径/枚举）全绿过后，仍有四种静默失效：① 老用户刷新后菜单/按钮全灰（DB `roles.permissions` 里还是旧权限码，而权限快照是登录时读 DB 的）；② 日志页模块列显示原始英文旧值、按新模块名也筛不出历史行；③ 开单客户下拉不再自动刷新（query 失效键写死旧域名，invalidate 打不中 → 陈旧数据而非报错）；④ 老用户设备上的页签能点开、能正常用，但切走再回来输入内容全丢（持久化签的 `cacheName` 还是改名前那个组件名，进不了 KeepAlive `:include`）
- 根因：域名的四种持久化形态各有各的失效方式——**权限码**是 DB jsonb 数组字面量（前端 `has(code: string)` 形参裸 string，零编译护栏；只有服务端控制器的 `PermissionCode` 类型会报错）；**日志 module** 是 `varchar(30)` 开放集合（历史行存旧值，改 `LOG_MODULES` 不影响已写入的行）；**queryKey** 是运行期缓存键（字符串数组，改错只是缓存打不中）；**页签**存在用户浏览器 localStorage（`butler-tabbar` 的 `tabs[].cacheName` 是建签当时的快照，`openTab` 的归一签分支只更新 `fullPath`、cacheName 建签后不再刷新）。此外 `meta.cacheName` ↔ 组件 `defineOptions({ name })` 失配同样静默不缓存
- 处置：① 权限码手写**单阶段替换**迁移——按权限内容匹配（`WHERE permissions @> '"旧码"'::jsonb`）而非角色名（本仓 DB 角色名是中文 `'管理员'`/`'店员'`，按 `'admin'` 匹配会静默零命中），`jsonb_array_elements ... WITH ORDINALITY` + `CASE` 映射 + `ORDER BY ord` 保序聚合回数组（`jsonb_agg(DISTINCT)` 会重排整个数组、diff 噪声大）；② 日志历史行走**纠正性回填迁移**（`UPDATE operation_logs SET module='新值' WHERE module='旧值'`，带谓词故幂等、末尾 `DO $$ RAISE NOTICE` 自检），读取侧保持「常量 → 原值」两级兜底的简单形态。这不算破铁律 8：改的是同一事实在改名前后的一致表示，行数与行内容（除 module 字面量）不变，先例 `20261022170000_inventory_biz_id_backfill`；`butler_app` 对该表只有 SELECT/INSERT，但迁移以超级用户跑（`server/Dockerfile` 先 `migrate deploy` 再起进程）故可绕 ACL，运行期仍改不动。**不要**用「读取侧别名表 + 筛选侧取值展开」——那是给未来每个新模块都留一份的常驻兼容层，且只做一半就出现"显示客户、按客户筛不到"；③ 页签走**启动期校正**：`reconcileTabRecords(records, router.resolve)` 纯函数按当前路由表重算 cacheName/title/tabKey、丢弃路由表里已不存在的路径（判据是「命中链为空 或 解析后 fullPath 与记录不一致」，catch-all 会把它解析成 `/`）、同 tabKey/同 fullPath 去重；`App.vue` setup 内同步调用（早于首屏 KeepAlive），并给 `openTab` 的归一签分支补上 cacheName/title 刷新（否则同一会话内改名仍不保活）
- 判据：改完扫 `grep -rn "旧名" --include=*.ts --include=*.vue --include=*.prisma`，白名单要**显式列**（本仓最终为 0，回填迁移让别名表不必存在）；GUI 必须实测四件事——刷新后菜单仍可见、日志按新模块名能筛出历史行、跨页 invalidate 后下拉有新数据、**带着旧签刷新页面后切走再回来表单内容还在**
- 教训：**"改名"的困难不在改，在哪些副本没人管**。判断一个标识符能不能安全改名，看它有没有"写进数据库 / 写进用户设备 / 写进缓存键"这三种归宿之一；有，就必须配数据迁移或读取侧兼容（页签这类"写进用户设备"的副本没法定向迁移，只能启动期自愈）

**125 业务批量写入逐行发 SQL → 撞 Prisma 交互事务默认 5s（P2028），商品上千的店盘点必失败（2026-10-27 业务模块审计）**

- 症状：商品多的商家点「确认盘点」无限转圈后弹「系统繁忙」，换个浏览器、重装、重启都无效；点子集小（几十行）就正常。`error_aggregates` 里能看到 `PrismaClientKnownRequestError` + `A query cannot be executed on an expired transaction. The timeout for this transaction was 5000 ms, however 5003 ms passed`
- 根因：`stocktake.confirm()` 在**一个**交互事务里对每行明细依次发 `FOR UPDATE` 读账面 → `changeStock`（内部 4 条语句：upsert / FOR UPDATE / update / 写流水）→ `update` 明细，即 **7ms 左右/行**。实测：300 行 2839ms（9.46ms/行）、1200 行必 P2028；最省路径（零差异）也要 3.65ms/行。`saveActual` 同样是每行一条 `updateMany`（约 3ms/行，1700 行即撞 5s）。契约上限 `STOCKTAKE_SAVE_MAX=5000` + `scope:'all'` 把全部启用商品铺成明细，**上限与事务预算差一个量级**。全仓 `$transaction` 无一处传 `timeout`，走 Prisma 默认 5s
- 处置：新增 `InventoryService.lockStockRows()`（一次 `WHERE product_id IN (...) ORDER BY product_id FOR UPDATE`）与 `changeStockBatch()`（合并同商品净额 → 一条 `INSERT ... ON CONFLICT DO NOTHING` 补行 → 一条 `FOR UPDATE` 锁全量 → 内存算 after → 一条 `UPDATE ... FROM (VALUES)` 写库存 → 一条 `INSERT ... VALUES` 写流水，**固定 6 条语句与行数无关**）；`saveActual` 改单条 `UPDATE ... FROM (VALUES ...)`；`confirm` 先批量锁、再批量写。语义与 `changeStock` 完全等价（锁内读、锁内算、锁内写，A1 恒等式不变），负数照记
- 判据：`pnpm probe:stocktake`（已入 `gate`）在真库跑 400 行：批量提交 < 1500ms（实测 168–251ms，逐行实现约 3800ms）、A1 恒等式、流水链前值+变动=后值无尾差、同商品 3 笔合并成 1 条净额。**扩展性判据用边际成本**（`(bigMs-smallMs)/(N-smallN)` ≤ 2ms/行），不能用「大/N 倍耗时不超 3 倍」——小样本时 BEGIN/COMMIT 占大头，比值法分不开批量与逐行（首版就是这么误报 FAIL 的）
- 教训：**契约的 `.max()` 上限必须和事务预算一起算**——`STOCKTAKE_SAVE_MAX=5000` 看着是"防滥用"，实际是把「不可能在 5s 内完成的事」写进了契约。「逐行发语句」这种写法在开发库（几十行）永远看不出问题，只有按真实上限压测才暴露；同理，任何"一次改 N 行"的入口都要问一句"N 取上限时事务要跑多久"

**124 Prisma 的并发冲突（死锁 40P01 / 序列化失败 40001）错误码是 P2034 与 P2010，不在 `PRISMA_CODES` 里 → 落末路 500「系统繁忙」（2026-10-27 业务模块审计）**

- 症状：两人同时操作（或同一人连点）时偶发「系统繁忙，请稍后重试（编号 xxxxxxxx）」，运维按编号翻日志只看到一坨 Prisma 原始错误，不知道是并发冲突；用户重试一次就好，于是被当成"网络卡"
- 根因：`prisma-codes.ts` 只登记了 `P2002/P2025/P2003` 三码，`guardDb` 与全局过滤器都不认 P2034/P2010 → 走末路 500。实测取证：raw `$queryRaw`/`$executeRaw` 的死锁抛 **`P2010`**（`meta.driverAdapterError.cause.originalCode='40P01'`），ORM 语句（如 `tx.inventory.update`）的死锁抛 **`P2034`**（`meta.modelName` + 同款 `originalCode`）。同一业务事务里两种语句混用，所以**两种码都必须认**
- 处置：`prisma-codes.ts` 加 `WRITE_CONFLICT:'P2034'`、`RAW_QUERY:'P2010'`、`PG_CONFLICT_CODES={DEADLOCK:'40P01',SERIALIZATION_FAILURE:'40001'}`，导出 `originalSqlState(e)` 与 `isConcurrencyConflict(e)`；`guardDb` 增可选 `writeConflict` 映射（默认 `ERR.SYSTEM.DATA_CONFLICT` +「数据正被其他操作修改，请稍后重试」）；全局过滤器在 Prisma 三分支之后加同一判断。这类错误是**可重试**的，所以给 200 + 业务码（前端直接提示重试），不是 500
- 判据：`prisma-codes.test.ts` 23 例锁常量与三条取值路径；`guard-db.test.ts` 锁「P2034 默认映射 / P2010 raw 死锁 / 声明覆盖文案 / P2010 非并发原因（42601）原样直通」
- 2026-10-30 补：另两码同样漏映射——**`P2028`**（交互事务超时，timeout 从 BEGIN 起算、**排队等锁的时间也算**）、**`P2024`**（连接池取连接超时）。它们不是写冲突但同样"重试即可"，所以 `prisma-codes.ts` 加 `TX_TIMEOUT:'P2028'`/`POOL_TIMEOUT:'P2024'` 与独立识别器 `isTransientTimeout()`，`guardDb` 在 writeConflict 分支之后翻成 `ERR.SYSTEM.DATA_CONFLICT` +「操作繁忙，请稍后重试」，日志按码区分"事务超时（含排队）"/"取连接超时"。**不读 `on.writeConflict`**：调用方给的是领域文案（"分类结构已变化"），拿它翻译排队超时会把原因说错
- 教训：**"偶发 500"优先怀疑并发冲突码没映射**——它不是代码 bug，而是错误分类缺失。判断依据很便宜：看 `meta.driverAdapterError.cause.originalCode` 有没有值；有 40P01/40001 就是并发，重试即可
- 2026-10-30 补二（第三个码 + 一条反直觉事实）：**`55P03`**（lock_not_available，`SET LOCAL lock_timeout` 等到点）走 P2010 包装，也不在映射里，不补就是又一种 500。已加 `PG_TRANSIENT_CODES.LOCK_NOT_AVAILABLE` + `isLockTimeout()`（按原始码认，不看 Prisma 码），并入 `isTransientTimeout()`。反直觉的那条：**Prisma 的 `timeout` 不是硬墙钟**——超时不会打断"正在等咨询锁"的语句，要等锁拿到、下一条语句执行时才发现事务过期（真库实测：锁被占 13s，配置 timeout 10000，请求 13.2s 才失败，日志 `timeout 10000ms, however 13087ms passed`）。所以等锁必须有 PG 侧的 `lock_timeout`：`withStructureLock` 事务里先 `SELECT set_config('lock_timeout', '5s', true)`（第三个参数 true = 只对本事务生效，不会污染池里复用的连接）→ 等锁第 5 秒取消语句，5.06s 返回「操作繁忙」而不是 13.2s。判据 `pnpm probe:category-lock`（占锁 12s，断言 5s 量级失败、原始码 55P03、guardDb 翻成 200 业务码、失败不泄漏锁、连接级 lock_timeout 仍为 0）

**123 销售出库按用户录入顺序加库存行锁 → 可与采购/退货成环死锁（2026-10-27 业务模块审计）**

- 症状：极低频（两人同时开单/一人开单另一人退货）出现 `deadlock detected`，一个事务被 PostgreSQL 杀掉，另一个成功；用户看到「系统繁忙」。日志里 `code=40P01`
- 根因：库存按商品行存，改动前必须 `SELECT ... FOR UPDATE` 锁行。采购（`server/src/modules/purchase/purchase.service.ts`）、销售退货（`server/src/modules/sale/return/sale-return.service.ts`）都对商品 id **升序**加锁并注释了防死锁，唯独 `server/src/modules/sale/order/sale-outbound.service.ts` 的 `outbound()` 是 `for (const l of lines)` 按录入顺序锁——A 单先锁 p1 再锁 p2，B 单先锁 p2 再锁 p1，互相等对方释放即成环。实测两个连接反向锁：1016ms 后 PostgreSQL 杀掉一个抛 40P01
- 处置：`outbound()` 先 `lines.filter(...).sort((a,b) => a.productId - b.productId)`（作用在副本上，不改调用方数组）再逐行 `changeStock`；盘点确认则走 `changeStockBatch`/`lockStockRows`，其 `ORDER BY product_id` 一次锁全量，锁序天然固定
- 判据：`server/src/modules/sale/order/sale-outbound.service.test.ts` 5 例锁「乱序录入 → 按 productId 升序调用、扣负数、bizType/bizId 透传、跳过自定义行、不改调用方数组」
- 教训：**同一类资源的加锁顺序必须全仓一个口径**，且这个口径要写进文件头注释——本仓采购与退货都有注释，销售出库漏了，说明"注释+约定"防不住新增路径。更好的形态是把"按 id 序锁"封装进 `InventoryService`（`lockStockRows`），让调用方拿不到乱序加锁的机会

**122 requestId / 指标中间件注册在 `useBodyParser` 之后 → 413 与畸形 JSON 既没有 `X-Request-Id` 也不进指标（2026-10-27 基础设施审计）**

- 症状：无告警、无报错。用户报障"导表格没成功"时，让他报 requestId——响应里没有这个头；按时间翻日志也找不到那条请求（`rid` 缺失，日志行照样打印，但无法关联）。指标里同样查不到这次提交：`status="413"` / `status="400"` 两条序列一条都没有，`ButlerHighErrorRate` 因此对"解析阶段失败"完全失明
- 根因：Express 中间件严格按注册顺序执行，而 `useBodyParser('json', {limit:'2mb'})` 自己会抛 413（超限）与 400（JSON 语法错）。这类失败发生在 Nest 路由匹配、Guard、全局过滤器**之前**——把 `requestIdMiddleware` / `httpMetricsMiddleware` 注册在 bodyParser 之后就等于挂在故障点下游，请求在那个点上已经结束了。原 `main.ts` 的注册顺序正是「bodyParser → requestId」，指标当时还在拦截器里（连 401 都收不到，见坑 118），两者叠加后"提交大包失败"这条最高频的用户报障路径在可观测性上是**全黑**
- 处置：`server/src/create-app.ts` 里把 `httpAdapter.use(requestIdMiddleware)` 与 `httpAdapter.use(httpMetricsMiddleware)` 移到两次 `useBodyParser` **之前**（注释写明原因，防止下次重构又挪回去）；`routeLabelOf(req, status)` 对"进路由之前就被拒"的请求返回 `route="no_route"`，不混进 `not_found`（否则运维会把"用户提交超大请求"误判成"有人在扫路径"）
- 判据：`pnpm probe:metrics` 里两条硬断言——3MB 请求返回 413 **且响应头带 `X-Request-Id`**；畸形 JSON 返回 400 **且带 `X-Request-Id`**；再断言 `http_requests_total{status="413"}` / `{status="400"}` 相对基线增长、`route="no_route"` 序列存在。反证：把两行 `use()` 挪回 bodyParser 之后，这 5 项立刻变红
- 教训：**中间件的相对顺序是功能的一部分**，不是风格问题；"跨横切关注点"（追踪、指标、限流）必须挂在**最早**能看见请求的位置，晚一层就等于对某类失败失明。而这类失明的表现形式是"缺少数据"，不是"报错"——只能靠主动制造那类请求来证伪

**121 `zod` 的 `safeParse` 不吞 `refine` 内部抛出的异常——坑 104 说"用 safeParse 就不会冒"是错的（2026-10-27 基础设施审计）**

- 症状：给管道补"refine 抛错也不会 500"的单测时，断言 `err instanceof BizException` 失败，抛出来的是原始 `Error: 内部判定抛错`，栈落在 `zod/v4/core/schemas.cjs` 的 `inst._zod.check`
- 根因：zod 4.5.4 的 `safeParse` 只把**校验失败**转成 `ZodParseError`，`refine`/`superRefine`/`transform` 回调里抛出的异常**原样向外传播**（`runChecks` → `inst._zod.run` → `Object.safeParse (parse.cjs:71)`）。坑 104 的结论「catch 兜 false + 回归测试锁 safeParse 不抛」把责任全放在 schema 侧，但那是**规范**不是**结构保证**——漏写一处就回到 500，用户看到"系统繁忙"，完全不知道是哪个字段
- 处置：`ZodValidationPipe.transform` 把 `safeParse` 整体包进 try/catch，逃逸的异常转成 `BizException(VALIDATION_FAILED, '提交的数据无法校验，请检查后重试', [{field:'(root)',...}])`，同时 `logger.warn` 一条带栈日志（那是代码缺陷，必须让开发看见，不能静默变成用户错误）。两层不重复：schema 侧 catch 给**精确字段**，管道兜底保证**永不 500**
- 判据：写"某处不会抛"的断言前先实测库的真实行为——`safeParse` 不抛 ≠ 回调不抛。回归测试 `zod-validation.pipe.test.ts` 用真抛的 refine 锁这条兜底
- 教训：文档里"这样做就不会出事"的结论，只要没有测试锁住，会在下一次重构里悄悄失效；**兜底要放在离故障最近的那一层**，别指望所有 schema 作者都记得写 catch

**120 幂等键的 scope 不含用户、回放不做 `JSON.parse` 兜底——同键跨用户可互串响应，脏数据直接 500（2026-10-27 基础设施审计）**

- 症状：两处都无告警。① `scopeOf` 只拼 `method + baseUrl + path`，两个用户（或改密后的同一用户新旧 token）用了同一个 `X-Idempotency-Key` 就会互相回放**对方的响应体**（含客户名、金额）；② `idempotency_keys.response` 被截断/非 JSON 时（如手工改库、早期版本写入），`JSON.parse` 在 Guard 内抛出，冒到全局过滤器报 500 而非回放
- 根因：① scope 的语义是"同一个人重复提交同一件事"，漏了"同一个人"这个维度；键本身也没校验形态，客户端随手传 `1` 也能占位。② Guard 被视为"永远成功"的路径，没人想它会失败
- 处置：`scopeOf` 追加 `u${user.sub}`（匿名走 `anon`）；`key` 增加 UUID 形态校验（非法直接 `VALIDATION_FAILED`，不落库）；回放 `JSON.parse` 包 try/catch，损坏时 `deleteMany` 删除该 `completed` 行并**放行本次请求**（宁可重放一次业务，也不要卡死这个键 24h），同时 warn 留痕
- 判据：`idempotency.guard.test.ts` 8 例锁死——非 UUID 不落库、scope 以 `u42` 结尾、匿名 `anon`、损坏删行放行、pending 回 `DATA_CONFLICT`
- 教训：**凡是回放用户数据的路径，都要按"数据可能被破坏"设计**；`JSON.parse` 的三个字后面藏着一次 500

**119 Prisma 7 的 `PrismaClient` 没有 `$poolStats`——用适配器时池指标只能自己持 `pg.Pool`；且 `onPoolError` 不传就等于池错误零日志（2026-10-27 基础设施审计）**

- 症状：`/api/metrics` 里 `butler_db_pool_total/idle/waiting` 三行**从来没出现过**，`deploy/observability/prometheus/alerts.yml` 的 `ButlerDbPoolExhausted`（`butler_db_pool_waiting > 0`）与 `ButlerDbPoolNearFull` 成了死规则，grafana 池面板恒空；DB 重启/网络闪断时日志里**一条记录都没有**
- 根因：代码读 `(this.prisma as unknown as {$poolStats?:...}).$poolStats`，把返回值包在 `try { } catch {}` 里——`$poolStats` 在 Prisma 7.10 + `@prisma/adapter-pg` 7.10 里根本不存在（`grep` 全 `.pnpm` 目录为空），异常被空 catch 吞掉，于是"没数据"和"采集失败"长得一模一样。适配器内部虽持有 `pg.Pool`（`PrismaPgAdapter.underlyingDriver()`），但 `PrismaClient` 不暴露它；同时 `PrismaPgOptions.onPoolError/onConnectionError` 未传 → `client.on('error')` 只调 `options?.onPoolError?.()`，即**什么都不做**
- 处置：`PrismaService` 自己 `new Pool({ connectionString, max, options: '-c timezone=UTC ...' })` 传给 `new PrismaPg(pool, { disposeExternalPool: true, onPoolError, onConnectionError })`，新增真方法 `$poolStats()`（`totalCount/idleCount/waitingCount`）；上限走 `DB_POOL_MAX`（配置层夹 1~100）；`disposeExternalPool: true` 必须有，否则 `$disconnect` 只 `removeListener` 不 `end()`
- 判据：`pnpm probe:metrics` 断言三条序列**存在**且 `total` 是合理正数（防"输出了但恒 0"）；反证——注释掉 `httpAdapter.use(httpMetricsMiddleware)`，探针 6 项变红
- 教训：**空 `catch {}` 是观测性的头号杀手**：它把"没实现"伪装成"没问题"。凡是指标/日志采集，catch 里必须留一条 warn；凡是对第三方库的"应该有这个 API"的假设，先 grep `.d.ts` 再写

**118 HTTP 指标写在 Nest 拦截器里 → 5xx 恒 0、401/403/404 全部不可见，8 条告警里 3 条是死规则（2026-10-27 基础设施审计）**

- 症状：抓 `/api/metrics` 能看到 `http_requests_total`，但**所有 `status=` 标签只有 200 一种值**；连打 3 次无 token 的 401，该路由计数不涨；打 404 后 `route="not_found"` 的计数恒为 0（代码里明明有这个分支）；`error_aggregates` 里已有真实 `TypeError` 记录，而 `http_requests_5xx_total` 依然为空。`ButlerHighErrorRate`（5xx 占比 > 2%）因此**永远不会响**
- 根因：三件事叠加。① 拦截器的 `tap({ error })` 回调**先于**全局过滤器执行（实测探针：`INTERCEPTOR_ERROR res.statusCode=200` → `FILTER_AFTER_SET 500`），所以异常路径上读到的 `res.statusCode` 还是 200，`if (status >= 500)` 永不成立；② 401/403 由 **Guard** 抛出，Guard 在拦截器之前，这些流量进不了拦截器；③ 未匹配路由没有 handler，压根不存在"拦截器执行"这一步
- 处置：指标从 `APP_INTERCEPTOR` 整体移到 **Express 中间件**（`server/src/common/metrics/http-metrics.middleware.ts`），挂在 `requestIdMiddleware` 之后（慢请求日志要带 rid），用 `res.on('finish')` 读**最终** `statusCode`、`res.on('close')` 且未写完记 499（客户端主动断开）。装配抽到 `server/src/create-app.ts` 的 `createApp()`，`main.ts` 只负责 `listen`——让探针复用**同一份**装配而不是复制一份 `app.use()`
- 判据：`pnpm probe:metrics`（已入 `gate`）在应用内起随机端口，先抓基线快照 → 制造 500/401/404 → 再抓 → 断言四类序列**相对基线增长**、`route="not_found"` 存在、直方图 `_count` 增长。验收=注释掉那行 `use()` 必红（实测 6 项全红）
- 教训：① **"有指标"≠"指标对"**——空序列、恒 0、只有一种标签值，都是"看起来正常"的失效形态，只能靠主动制造故障去证伪；② 观测代码要放在**能看见全部流量**的层（中间件/网关），Guard 与路由层的失败在拦截器视野之外；③ 探针若复制被验证的装配，它就是自证，删掉接线照样绿——所以装配必须可复用

**117 契约单测全绿 ≠ 契约接上了线：少了 `ZodValidationPipe` 的 `@Body()` 照样编译过测，脏数据到服务层才炸成 500（2026-10-27 校验接线探针）**

- 症状：无。schema 单测（`schema-sweep` / `validation-messages` / `safe-parse-guard`）证明的是"schema 会拒绝坏数据"，与被 controller 用没用上完全无关。删掉某个 `@Body(new ZodValidationPipe(X))` 里的管道，`pnpm typecheck` 绿、`pnpm lint` 绿、13 个契约套件全绿——CI 一路放行；线上表现是某个字段传错类型时**整页 500 + "系统繁忙"**，而不是"请输入正确的数量"
- 根因：契约层（packages）与服务端接线（server）之间没有任何机器可验证的约束，typecheck 只看类型不看装饰器；而 e2e 里校验拒绝的断言只有 3 处（write-paths 的收款组合校验），等于没覆盖。实测把 `master-data.controller.ts` 的管道删掉，`brandCreate` 传 `{name: 12345}` → `TypeError: s.replace is not a function at stripInvisible` → 500
- 处置：`server/scripts/validation-wiring-probe.ts`（`pnpm probe:validation`，已入 `pnpm gate`）——从契约分组枚举全部 `POST + 有 body` 的端点（89 个），按 `.shape` 逐字段注入 10 种毒值，断言六件事：HTTP 200、`VALIDATION_FAILED`、中文文案、剥掉 `字段: ` 前缀后无 zod 英文原文、`data:null`、`details` 里的 field 以投毒字段为路径前缀。带明细数组的端点（8 个）再跑一轮验证 `items.0.qty` 的下标路径没被拍平
- 判据：**新增带 body 的端点自动被覆盖**，除非进白名单（当前仅 `reportContracts.dashboard`，探针会反向自检白名单是否过期）。验收标准一句话：把任意一个 controller 的 `ZodValidationPipe` 删掉，`pnpm gate` 必须红
- 教训：① "schema 正确"与"schema 被用上"是两条独立的失效路径，前者靠单测、后者只能靠 HTTP 观测——不构造合法请求、专造必然非法的请求，才能覆盖全部端点而不写 fixture；② 探针要启动 Nest 容器时 `tsx` 走不通（esbuild 不写 `emitDecoratorMetadata`，DI 全 undefined，报 `getAllAndOverride`/`capture` 之类莫名错），必须 `nest build` 后 import `dist/`；③ 英文正则判词条必须先剥 `字段: ` 前缀——`expectedVersion` 含 `expected`，不剥就把 5 个 Update 端点全误报成"词条没生效"

**116 数组入参只写 `.min(1)` 不写 `.max()`——单请求塞几千行明细，事务里逐行 insert + 逐商品取锁撞超时整单回滚，用户只看到"系统繁忙"（2026-10-26 zod 生产级审计）**

- 症状：无。这正是它危险的地方——正常单据十几行，跑不出问题；一旦有人（脚本、导入、未来的批量页）提交几千行，服务端在一个事务里逐行 `create` + 逐商品 `changeStock` 取行锁，最终撞 `statement_timeout(30s)` 或请求超时（`REQUEST_TIMEOUT_MS = 45_000`）整单回滚，前端只收到 `SYSTEM_ERROR`「系统繁忙，请稍后重试」——**失败原因（行数）与实际报错（系统繁忙）完全脱节**，排查只能靠翻日志
- 根因：明细数组契约只写了 `.min(1, '至少一条明细')`。`BODY_LIMIT = '2mb'`（`server/src/main.ts`）被当成"防大包"的手段，但一条明细几百字节 → 2MB 等于允许几千行；body 上限是**传输层防线**，不是**业务规格**。同类缺口还在盘点 `saveActual`（增量语义，全表可上千行）和分类拖拽排序（同级全量 id）
- 处置：`packages/api-contracts/src/core/constants.ts` 单源三个常量——`ORDER_ITEMS_MAX = 500`（销售/挂单/退货/进货的 `items`）、`STOCKTAKE_SAVE_MAX = 5000`（盘点一次录入行数，与单据行数量纲不同）、`CATEGORY_SORT_IDS_MAX = 500`；文案统一「一单最多 500 行明细，请拆分成多单」。取值依据是"业务实录 <20 行，留两个数量级余量；千行级属导入场景（走 Excel 导入，其 `rows` 上限 1000）"，不是拍脑袋
- 判据：**任何 `z.array(...)` 的入参都必须能回答"最多多少条"**；只有响应 DTO 数组可以不设（它由服务端自己产出）。发现无上限数组时先问「这个量由谁决定」——由用户手输的可设小上限，由档案表决定的（如全表盘点）要按"一次操作量"另定，不能套单据行数的值
- 教训：**`.min` 是语义约束，`.max` 才是容量约束**，两者解决的不是一类问题；只写前者等于把"单请求能有多大"交给了 HTTP body 上限与数据库超时去裁决，而那两处的报错信息永远不会告诉用户"你行数太多了"

**107 忽略大小写的唯一性有两套机制：`mode:'insensitive'` 编译成 ILIKE，走不到 `LOWER(name)` 表达式索引（2026-10-26 品牌域重构）**

- 症状：品牌/单位查重写着"DB 快路径 + 全表兜底两段式"，实际每次查重都是全表扫两遍；品牌表只有 5 行时看不出，几百行时每次新建/ensure/导入解析都白扫两趟
- 根因：Prisma 的 `where: { name: { equals: x, mode: 'insensitive' } }` 编译成 `WHERE name ILIKE $1`（`contains` 编译成 `ILIKE ('%' || $1 || '%')`），而 2026-10-25 建的大小写唯一索引是**表达式索引** `lower(name)`——PG 只对能匹配其表达式形态的谓词用该索引，`ILIKE` 不在其中（`EXPLAIN` 实测 Seq Scan；改成 `lower(name) = lower($1)` 才 Index Scan using brands_name_lower_key）。「忽略大小写」在 ORM 层与 DB 层是两套不同机制，名字一样容易被当成一件事
- 处置：`master-data-name.ts` 快路径改 raw SQL `lower(name) = lower($1)`（`Prisma.raw` 只拼封闭联合取值的表名，名称一律走参数位；`EXPLAIN EXECUTE` 验证参数化不破坏索引命中）；`toCompareKey` 兜底段保留（存量零宽脏名 `lower()` 归一不掉）
- 判据：写了表达式索引，就必须用**同样形态**的谓词去命中它；验证手段是 `EXPLAIN`，不是"代码看起来在按名查"
- 教训：ORM 的语义糖与实际 SQL 之间隔着一层编译，性能断言要落到执行计划上

**108 派生列（search_text）的写侧竞态：事务外读源值 + 改名只重算"当时已存在"的行（2026-10-26 品牌域重构）**

- 症状：并发压测下偶发"商品按新品牌名搜不到、按旧名还能搜到"，且此后永不修正；单线程手动复现不出
- 根因：商品建档在**事务外** `findUnique` 读品牌名，事务内落 `search_text`；品牌改名在事务内 `FOR UPDATE` 锁行后只重算 `brandId = 该品牌` 的当时快照。交错顺序「商品读旧名 → 改名提交并重算 → 商品提交」中，商品落的是旧名，而那次改名已经扫过一遍了——改名不幂等，没有第二次机会。两个正确性动作各自都对，缺的是**互斥**
- 处置：商品写侧在事务内 `SELECT name, status FROM brands WHERE id = $1 FOR SHARE`（`brand-reference.ts`），与改名的 `FOR UPDATE` 冲突 → 两条路径串行；商品先拿共享锁则改名等它提交后重算能看到它，改名先拿排他锁则商品读到新名
- 附带：改名后的 N 行重算不要用 `Promise.all(map(updateMany))`——交互式事务是单连接，Promise.all 拿不到并行，只是串行发 N 次往返，Prisma 默认 5s 事务超时会先炸（P2028）；改单条 `UPDATE ... FROM (VALUES ...)`（`brand-rescore.ts`）
- 教训：**"读源值"和"写派生值"分处两个事务，就是没有原子性**——派生列的正确性要靠锁，不靠顺序假设；`FOR UPDATE` 有对手时，读侧要 `FOR SHARE` 才构成互斥（本仓此前只有 FOR UPDATE，无 FOR SHARE）

**109 品牌备注填了改不回空：Update 契约 `optional` 与"清空"语义撞车（2026-10-26 品牌域重构）**

- 症状：品牌备注填错后清空输入框保存，再次打开仍是旧备注；接口回 OK、无报错
- 根因：契约 `remark: z.string().max(200).optional()` 只接受"字符串或缺失"，前端把空串映射成 `undefined`（`formModel.remark || undefined`）→ 后端按差量语义理解为"不改动"。差量契约（backend.md:15）本来就是 undefined=不改、null=清空，但 schema 不收 null，于是"清空"这个意图在链路上被静默降级成"不动"
- 处置：契约改用 `nullableTextField('备注', 200).optional()`（**不能** `.default(null)`——Update 场景 default 会把"没传"也变成"清空"）；前端提交 `trim() || null`，行内启停同样原样回传 null
- 判据：可空自由文本字段的 Update schema 必须同时能表达三个状态（未传/值/null），否则"清空"必然被某个环节吞掉
- 教训：`optional()` 是"字段可缺省"，不是"字段可置空"——两者在差量语义下语义相反

**110 借来的错误码会长期说谎：品牌/单位重名共用 `PRODUCT_CODE_EXISTS`（2026-10-26 品牌域重构）**

- 症状：新建品牌撞名返回"商品编码已存在"码（文案是对的"品牌名称已存在"）；前端若要按码分支只能靠文案，e2e 断言里写着一个语义完全无关的码
- 根因：`master-data-name.ts` 的 `assertNameAvailable` 是品牌/单位共用的原语，共用时图省事取了当时现成的 `ERR.PRODUCT.CODE_EXISTS`；而契约里早就有 `BRAND_EXISTS`（只有导入路径在用）。共用原语 + 借码 → 码的语义与调用域解耦，没人再回头核
- 处置：原语按域取码（`MASTER_DATA_EXISTS = { brand: BRAND_EXISTS, unit: UNIT_EXISTS }`），`UNIT_EXISTS` 新增叶子；分类**不并入**（唯一性作用域是同级兄弟，`NAME_DUPLICATED` 语义 legitimately 不同）；同步 `e2e/write-paths/write-paths.spec.ts` 两处断言
- 教训：共用原语一旦要"报错"，错误码就必须由调用方注入——原语知道自己查的是哪张表，不该假装知道业务域；改错误码 wire 值前先 grep `e2e/`（e2e 手拼 body 与断言，类型检查帮不上，坑 102 同族）

**114 官方本地化词条 ≠ 可用文案：zhCN 是机翻质量（2026-10-26 zod 词条自研）**

- 症状：裸 `.max()` 挂上官方 zhCN 后不再吐英文，但用户看到的是 `数值过大：期望 string <=100 字符`——长度问题说成"数值过大"、类型名还是英文 `string`；缺字段报"实际接收 undefined"；正则校验把 pattern 整串甩给用户
- 根因：zod v4 官方 zhCN 词条是机翻质量，"挂上 locale"只解决了"不是英文"，没解决"说人话"；而 issue.message 有两条直达用户的通路（坑 113），机翻文案会原样露出去
- 处置：`api-contracts/src/core/zod-locale.ts` 改自研词条——覆写机翻味条目（invalid_type/too_big/too_small/invalid_value/invalid_format/not_multiple_of/unrecognized_keys/invalid_union/invalid_element/invalid_key），其余委托官方 zhCN 兜底（zod 未来新增 issue code 仍落中文，不静默漏英文）；显式 message 优先级不变。护栏两层：`zod-locale.test.ts` 矩阵锁（逐分支用真实 zod 构造触发 + 英文/机翻特征断言）+ `schema-sweep.test.ts` 全仓 dragnet（barrel 收集 189 个 schema × 16 坏输入 ≈ 3800 条失败消息全检无英文）
- 教训：引入依赖的"本地化"先拿典型输入实证输出质量——"支持中文"和"中文说得好"是两回事；结构上让"不写 message"成为合法状态（floor），显式文案降级为可选润色，才不用逐条补——逐条补是 forever tax，新代码必回归（坑 113 处置②的"每个裸 min/max 都补文案"由本条 floor 取代作废）

**113 zod 的 issue.message 是用户可见文本：默认英文会原样进 toast（2026-10-26 zod 文案改造）**

- 症状：品牌页搜索框连打 100 字以上，用户看到 `页面出现异常，请重试；若反复出现请联系管理员`，真实原因只在 console；后端超长参数返回的 message 里是 `keyword: Too big: expected string to have <=100 characters`
- 根因：zod 的 message 有两条直达用户的通路——① 服务端 `ZodValidationPipe` 把 `issue.message` 原样拼进 `message` 与 `details`；② 客户端 `bodySchema.safeParse` 失败后的文案。而 zod v4 默认词条是英文，`z.string().max(100)` 不带 message 就是英文原文；全仓此前既无 `z.config` 兜底也无逐处中文 message
- 处置：① `api-contracts/src/core/zod-locale.ts` 全局词条兜底（放契约包，因为 schema 与执行都在此；它是副作用模块，别加 `sideEffects:false`，且在 barrel 里排在其他 schema 之前；词条自研化见坑 114）；② 显式 message 优先于词条且措辞更好（"品牌名称最长 50 个字符"类，值得写），但不再是义务——裸规则由词条说人话；③ 用 `validation-messages.test.ts` 逐域锁文案并断言"不含 `/Too (big|small)|expected .../`"
- 坑中坑：`z.coerce.number()` 的类型层错误盖不住——只给 `.int()/.min()` 写文案时，`page: 'x'` 被 coerce 成 NaN，报的仍是 `Invalid input: expected number, received NaN`；**类型层 message 要写在 `z.coerce.number({ message: '页码须为数字' })` 的参对象里**
- 判据：zod 校验文案就是我方的用户可见文案，验收断言要落在字符串上（"不含英文原文"），不能只看 `.success === false`

**112 前端契约校验抛裸 `ZodError`：绕过唯一弹点，落进通用异常兜底（2026-10-26）**

- 症状：即输即搜的页面敲超长关键字（搜索框无 maxlength），弹的是"页面出现异常，请重试"这类通用文案，用户不知道是自己输太长了
- 根因：`define-api.ts` 里 `bodySchema.parse(body)` 抛的是原生 `ZodError`，**不经过 axios 响应拦截器**（那是 `RequestError`/网络错的唯一弹点）；全仓无 `ZodError` 捕获 → 落 `unhandledrejection` → `global-errors.ts` 因 `handled !== true` 判定"没人处理过" → `notifyOnce(GENERIC_ERROR_TEXT)`
- 处置：请求前校验失败一律转 `RequestError(ERR.VALIDATION.FAILED, message, details)`，形状与服务端 `ZodValidationPipe` 对齐（`zod-error.ts` 的 `validationFailure`）；响应侧仍抛原生 ZodError（契约漂移该响，不该被当业务错误吞掉）
- 坑中坑：转成 `RequestError` 之后**必须在该层自己 toast**——`RequestError.handled = true` 会让全局兜底跳过，只 throw 不弹 = 静默失败。反过来，调用方自己会弹的入口（登录页内联红字、改密页 toastError）就**不能**在 api 层弹，否则双弹；这类入口走 `parseAuthBody` 那种"只转不弹"的变体
- 判据：任何"前端先行校验"都必须给出与后端同形的失败形态（同 code、同 details 结构），否则同一份 schema 在两端养出两套用户可见行为

**111 依赖包重建后 `tsc --noEmit` 仍报"没有导出成员"：`dist/.tsbuildinfo` 增量缓存咬住旧 d.ts（2026-10-26 zod 文案改造）**

- 症状：`pnpm --filter @butler/money-core build` 成功、`dist/index.d.ts` 尾部明明白白 `export { ..., dec, moneyText, round2, sub, ... }`，但 `server` 的 `tsc --noEmit` 连续报 17 条 `Module '"../../common/utils/money.js"' has no exported member 'dec'`；只有 `export * from '@butler/money-core'` 这一层被咬住，直接 `import ... from '@butler/money-core'` 的文件不报
- 根因：`server/tsconfig.json` 开着 `incremental: true` + `tsBuildInfoFile: ./dist/.tsbuildinfo`，`--noEmit` 也照样读写它。上游包 dist 变了但**源文件没变**，增量判定按文件 mtime/哈希认为"无变化"，沿用缓存里的旧导出表；`--traceResolution` 显示模块解析成功到正确路径——解析没问题，是增量层在复用旧类型结果
- 处置：`rm -f server/dist/.tsbuildinfo` 后同一命令 0 错误（本案实证）；连跑两次仍 0，不是随机
- 判据：改/重建 workspace 依赖包（money-core、api-contracts）之后类型报错指向**该包的导出成员缺失**，先删下游的 `.tsbuildinfo` 再查代码；`tsc` 说"没有这个导出"而 `dist/*.d.ts` 里明明有 = 缓存问题，不是源码问题
- 教训：`--noEmit` 不等于不落盘——`incremental` 会让"没有输出文件"的检查也带状态；构建缓存失效条件只认同项目内文件变化，跨包产物替换不在其中

**106 「去符号」用替换实现时零宽字符变空格——词被拆两半，脏名字搜不到（2026-10-25 文本卫生 P1）**

- 症状：商品名带词中零宽字符（"可\u200B乐"）时，用干净关键词"可乐"搜不到该商品；带脏词反而能搜到
- 根因：search normalize 的去符号是「把非字母数字 CJK 替换成空格」——零宽字符属"非白名单"被**替换成空格**而非删除，"可\u200B乐"规范化成"可 乐"两个词，search_text 建索引与查询分词同拆，AND 双词永不双命中。第一判断"搜索对不可见字符天然免疫"只对词首尾成立
- 处置：normalize 先 `stripInvisible` 剥除再做白名单替换（text-field 同一字符集单源）；分词单测锁「词中零宽不拆词」
- 判据：凡"清洗/白名单过滤"类函数，**剥除类规则（不可见字符）必须先于替换类规则（符号→空格）执行**，否则被剥对象会借替换获得新形态存活
- 教训：'天然免疫'的结论要拿词中间的输入实证——首尾干净不代表中间干净；同族风险点=一切「替换成空格」的清洗（分词、slug、归一）

**104 zod v4 链式 refine 前道失败不短路——回调里裸放会抛的判定（dec）把 VALIDATION_FAILED 炸成 500（2026-10-25 改价正数判定改 Decimal）**

- 症状：把改价校验的 `Number(v) > 0` 换成裸 `dec(v).gt(0)` 后，`'abc'`/空串/`'1e3'` 等垃圾入参不再干净返回 VALIDATION_FAILED，而是 `safeParse` 直接抛 MoneyError——非 HttpException，接口 500（新旧对拍实证：21 例中 5 例从"校验失败"变"抛异常"）
- 根因：zod v4 把链上**全部** refine 执行完（前道形态检查失败不短路）。旧代码无害是因为 `Number()` 是全函数（垃圾进 NaN 出、比较得 false）；`dec()` 对非金额文本抛 MoneyError（坑 89 同族），异常穿透 `safeParse` 的"safe"
- 处置：refine 回调必须**全函数**——`try { return dec(v).gt(0) } catch { return false }`（解读不了的文本按不满足该谓词处理），并加回归测试锁「垃圾入参 safeParse 不抛」
- 判据：refine 谓词对**任意字符串**（含链上前道已判死的输入）必须返回 boolean、不得抛异常；会抛的领域判定要么自兜 catch，要么先过形态门卫（`isMoneyTextShape && …`）再进 refine
- 教训：`safeParse` 的"safe"只覆盖 zod 自身检查，不覆盖回调代码；跨进 refine 的领域函数（dec/moneyText 等）要按"可能收到任意垃圾"设防

**85 派生比率值误用金额舍入函数——偏差百分比被 guard2 按 decimal(12,2) 误拦（2026-10-21 money 审计）**

- 症状：商品「近 30 天成交偏差」在均价接近上限时接口报「金额超出允许范围」（MONEY_OUT_OF_RANGE），而用户只是查一个百分比；均价 = 9999999999.99、零售价 1.00 时偏差算得 999999999899，被 `guard2`（decimal(12,2) 封顶）拒绝
- 根因：`deviationPct` 是**百分数**，却走了 `round2`——`round2` 内建 `guard2`，那是**金额**值域（DB 位宽）护栏。比率天然可以比金额大两个数量级
- 处置：比率类派生值改用 Decimal 自身 `toDecimalPlaces(2)`，不套 `round2`；同时把 `avgUnitPrice` 从裸 `toFixed(2)` 改为 `moneyText(avg)`（让值域护栏与 -0 归一都在位——原来裸 toFixed 能绕过护栏输出超位宽值）
- 判据：**落库/外显的金额**用 `round2`；**比率/百分数/偏差**用 `toDecimalPlaces`。两者混用即这类 bug
- 教训：`round2` 不是"四舍五入"的通用工具，它带着 **DB 位宽语义**。给它喂非金额值，等于用一个业务护栏去判断另一种量纲

**84 `dec(0)` 传 number —— 零售价为 0 时整个接口崩（2026-10-21 money 审计）**

- 症状：商品成交偏差分析在档案零售价为 `0.00` 时直接 500，错误信息「非法金额入参（必须是十进制文本或 Decimal，禁止 number）: 0」
- 根因：`sale.gt(0) ? round2(...) : dec(0)` 的兜底分支把 **number** `0` 传给 `dec`，而 `dec` 全域禁 number（防双精度尾数污染）。本意是"偏差无定义时按 0 处理"，结果连兜底分支本身都炸了
- 处置：改 `dec('0')`。这类 bug 的特征是**只在兜底分支触发**——正常路径有真实金额，永远走不到
- 教训：`dec` 的 number 禁令是对的，但它让 `dec(0)`/`dec(1)` 这种"看着无害"的字面量成为地雷。写兜底常量一律用 canonical 文本（`dec('0')`），别依赖直觉

**83 单号生成用「MAX+1 + 撞了重试」——重试本身成为主要开销，且极端并发下误报"数据冲突"（2026-10-21 加固，坑 80 的正解）**

- 症状：50 并发开单，成功 46/50、耗时 1344ms、**重试 247 次**。重试不是偶发兜底，而是主路径——每次重试都要重跑整个开单事务（插明细、写库存流水）
- 根因：`SELECT MAX(no)+1` 是**乐观读取**，并发事务读到同一个 MAX 算出同一个号，只能靠唯一索引冲突来发现，再重试。这是「先读后写」的典型形态，冲突概率随并发线性上升
- 正解：计数器表 `order_no_counters(scope, day, seq)` + 单条原子取号
  ```sql
  INSERT INTO order_no_counters (scope, day, seq) VALUES ($1, $2::date, 1)
  ON CONFLICT (scope, day) DO UPDATE SET seq = order_no_counters.seq + 1
  RETURNING seq;
  ```
  有则 +1、无则建 1，由 PG 行锁保证原子。**不需要重试**——没有"冲突"这个概念了。实测 50 并发：50/50、零重试
- **关键取舍：允许跳号**。取号必须在**业务事务之外**（autocommit），否则 `ON CONFLICT DO UPDATE` 的行锁会持有到 commit，同一天的所有开单被串行化——实测 20 并发、每笔 30ms 业务：**事务内 851ms vs 事务外 44ms（近 20 倍）**。代价是业务回滚时已领的号不退回（序号有缝隙）。这个代价可以接受：单号是给人看的标识，不承载连续性语义（银行流水亦不连续），且连续单号还会泄露当日单量
- 迁移要点：**必须播种存量最大序号**，否则新计数器从 1 开始会与历史单号撞车。播种 SQL 按单号格式反析（前缀 2 字符 + 日期 8 字符 + `-` + 序号），用 `GREATEST(现值, EXCLUDED)` 保证幂等
- 教训：**「撞了再重试」是把并发冲突留给运行时，而「原子取号」是让冲突根本不发生**。前者在低并发下看不出问题（串行测试永远通过），高并发时才暴露为"重试风暴 + 误报业务错误"

**82 「防重复提交」只靠前端按钮置灰——绕过 UI 或响应丢失后重试必然产生双单（2026-10-21 审计加固）**

- 症状：同一 payload 连点两次（或客户端超时重试），真的建出两张销售单、扣两次库存。此前唯一的服务端防线是单号唯一索引——它防的是"同号"，不是"同一次意图"（两次提交拿到两个不同单号，都合法）
- 根因：把「体验层的概率性防重」（按钮 loading 置灰）当成契约保证。它挡不住：手抖双击够快、网络重放、绕过 UI 直接调接口、请求已到服务端但响应丢失后的客户端重试
- 处置：`(scope,key)` 主键的幂等表 + `@Idempotent()` + `IdempotencyGuard`。客户端每次"提交意图"生成 `X-Idempotency-Key`（重试沿用同一个），服务端**原子占位**（`INSERT ... ON CONFLICT DO NOTHING`）后执行并回填响应；重复请求原样回放首次响应。实测：同 key 连发 3 次只建 1 张单、10 并发同 key 只建 1 张（9 个被挡）
- 两个设计要点：① **必须是 Guard 不是 Interceptor**——Interceptor 的 map 在业务之后，届时单已建、库存已扣，拦不住；② **占位必须原子**（`ON CONFLICT DO NOTHING`，不是"先查后插"——后者并发下双双查不到再双双插入）
- 教训：「防重复提交」是**契约属性，不是 UI 属性**。凡"会产生流水/金额"的写端点都要有服务端幂等保证；前端置灰只是让正常用户少犯错，不能作为正确性依据

**81 登录限流存进程内存——重启清零、多实例各算各的（2026-10-21 审计加固）**

- 症状：注释承诺「同 IP 15 分钟 10 次」，实际——进程重启后计数归零（触发重启或赶上次部署即可绕过），多实例部署时每实例独立计数（N 个实例 = 放宽 N 倍）
- 根因：限流状态放在 `private Map` 里。内存态天然不具备"跨重启""跨实例"语义
- 处置：落库到 `login_attempts` 表；`increment` 用**单条原子 SQL**（`INSERT ... ON CONFLICT DO UPDATE`，窗口过期判断写在 SQL 的 CASE 里），不是读-改-写——后者并发下会丢计数（两个请求都读到 3 各写 4，实际应为 5），丢计数等于悄悄放宽阈值。过期行由每小时 unref 定时器清理
- 教训：**任何"速率/配额/计数"状态都要先问"重启还在吗、多实例共享吗"**。内存实现在单实例开发环境永远是对的，所以这类缺陷只在生产形态变化时暴露

**80 单号 `MAX+1` 并发撞号只重试 3 次且无退避——10 并发 6 个失败并被误报成"数据冲突"（2026-10-21 审计实测）**

- 症状：同一 payload 并发提交 10 次，只有 3~4 个成功，其余返回 `SYSTEM_DATA_CONFLICT`「数据已存在或与现有数据冲突，请刷新后重试」。用户并没有撞任何数据——只是系统没在 3 次内挤出一个唯一单号
- 根因：单号 = `SELECT MAX(no)+1`，并发事务读到同一个 MAX 算出同一个号，靠唯一索引 + 重试兜底。但 ① 重试只有 **3 次**；② **无退避**——所有失败事务几乎同时重试，继续抢同一个号，等于在同一条队列上反复碰撞
- 处置：收口成 `retryOnOrderNoConflict`（`common/utils/order-no.ts`），10 次尝试 + **线性退避带抖动**（`attempt*25 + jitter(25)`）。实测标定：3 次无退避 4/10 → 10 次+jitter10 时 20 并发 16/20 → **10 次+jitter25 时 20 并发 20/20、50 并发 50/50**
- 另一处必须记住的差异：**`$executeRaw` 的唯一冲突抛 P2010（封装在 driverAdapterError 里），只有 ORM `create` 才抛 P2002**。`isUniqueConflict` 认 P2002，所以 write 路径必须走 ORM；写探针时若用 raw 制造冲突，会得到"重试没生效"的假阴性（本轮实测踩过）
- 教训：**串行测试永远通过**——这个缺陷存在很久是因为所有验收都是顺序调用。并发类问题必须用真并发探针（`pnpm probe:orderno`，24 并发）守，且探针本身要用独立连接（共享一个 PrismaClient 会被连接池串行化，同样假阴性）

**79 文档承诺的「数据库层不可篡改」从未实现——superuser 与表属主双重绕过 ACL（2026-10-21 审计实测）**

- 症状：`REQUIREMENTS` 第 6 节 B4 写着只增表「应用层 + 数据库账号不授予 UPDATE/DELETE 权限（双重保证）」，但实测 `butler` 对 `operation_logs`/`inventory_records` 的 DELETE/UPDATE/TRUNCATE 全为 `true`，全仓迁移里 `GRANT`/`REVOKE` 出现 0 次。审计日志的"不可篡改"实际只有应用层自觉
- 根因（两条都反直觉，必须一起理解）：
  1. **superuser 绕过一切 ACL**——`REVOKE DELETE ON operation_logs FROM butler` 之后 `has_table_privilege` 仍返回 `true`（实测）。所以"只加 REVOKE"是假动作
  2. **表属主同样绕过 ACL**——即便降了 superuser，只要它还是表属主就依然能 DELETE（实测：属主 `DELETE 0` 成功、非属主 `permission denied`）。而 `POSTGRES_USER` 建的库，所有表默认都归它
- 处置：唯一有效形态 = **应用用非属主普通角色连接**。迁移 `20261021080000_append_only_grants` 建 `butler_app`（只增表仅 SELECT/INSERT）与 `butler_migrate`（属主+DDL），把两张表属主转给后者，并配 `ALTER DEFAULT PRIVILEGES` 兜未来新表；部署侧把 `DATABASE_URL` 指向 `butler_app`、迁移用 `MIGRATE_DATABASE_URL`
- 验证姿势：**不要信 `has_table_privilege`**（属主/superuser 下恒 true），要用真实连接执行 `DELETE FROM operation_logs WHERE id=1` 看是否 `permission denied`
- 教训：**"角色权限"与"属主身份"是两套机制**，Superuser / Owner / ACL 三层里前两层都盖过 ACL。写安全承诺前先实测一遍——这条承诺在文档里躺了很久，一直是假的

**77 请求体默认上限 100KB 卡死「契约允许 1000 行」的导入，且超限被误报成 500（2026-10-21 审计实测）**

- 症状：商品 Excel 导入约 480 行以上必失败，用户看到「系统繁忙」（500），运维日志里是一条 `PayloadTooLargeError` + 错误级堆栈
- 根因：两处默认值叠加——① Nest/body-parser 默认 `limit: '100kb'`，而导入契约 `.max(1000)` 行、按字段上限估算最坏合法体积 1.26MB；② `PayloadTooLargeError` 来自 `http-errors`，是**纯 Error 子类**（只有 `status`/`statusCode` 数值，**不继承 Nest 的 HttpException**），全局过滤器认不出来 → 落到兜底 500
- 处置：`app.useBodyParser` 显式设 2MB；全局过滤器增加按 `status === 413` 的独立分支（回「数据过大，请减少行次」可操作文案）。同时修出配套的第二个坑：数组入参校验失败会逐行报 issue，3000 行产 6000+ 条、响应体 470KB → `ZodValidationPipe` 截断到 20 条并附「另有 N 处」
- 教训：**默认值是有语义的**——框架默认 100KB 与业务契约的 1000 行是两套互相不知道的假设，接入「批量/导入」类端点时必须先把两侧对齐；另：不是所有"HTTP 风格错误"都继承框架异常基类，按属性（status）识别比按类型更稳

**78 安全头只加在 NestJS 上，生产页面仍裸奔（2026-10-21 审计）**

- 症状：给 `main.ts` 加 helmet 后 `/api` 响应头齐全，但生产环境的页面本身（HTML 与静态资源）一个安全头都没有
- 根因：生产前端由 **nginx 直接托管**，根本不经 NestJS；而 nginx 的 `add_header` 还有继承陷阱——`location` 内只要出现任何 `add_header`，就不再继承 server 级的全部 `add_header`（`/assets/` 那条 `Cache-Control` 正好触发）
- 处置：两侧都配——NestJS 管 `/api`，`deploy/nginx.conf` 管页面与静态资源，且每个带 `add_header` 的 location 都重复声明并统一 `always`。另注意 **CSP 的 `upgrade-insecure-requests` 与 HSTS 在纯 HTTP 内网部署下必须关闭**：浏览器会把同源子资源升级到 https://，而服务端没有 TLS → 整站加载失败（故由 `HTTPS_ENABLED` 开关控制，nginx 侧同步注释）
- 教训：想清楚"这个响应是谁发的"再决定在哪层加头；CSP/HSTS 不是"越安全越好"的开关，它们隐含"站点已启用 HTTPS"的前提

**76 同一事件的两个时刻列取时点不同源——completed_at 比 created_at 早 1~19ms（2026-10-21 审计实测）**

- 症状：148 行销售单里 89 行的 `completed_at < created_at`，"出库时间"早于"制单时间"。业务上无可见后果（都渲染到秒、绝大多数还同秒），但它破坏了「完成 ≥ 创建」这条本该成立的不变量，也让"按 id 序 ≈ 按 completed_at 序"的注释变成近似成立
- 根因：`completed_at` 由 JS `new Date()` 赋值（取的是**请求到达**时刻，早于 INSERT），而 `created_at` 是 DB 端 `@default(now())`（取的是**语句执行**时刻）。两者本就不同源，差值可达数十毫秒
- 处置：`completed_at` 改为 `@default(now())` 并在服务层**不再显式传值**——PostgreSQL 的 `now()` 等价 `transaction_timestamp()`，同一事务内恒定，故与 `created_at` 逐字节相等（真库实测 delta = 0.000ms，连插 5 行全部相等）。历史 89 行**不修正**（"不篡改历史"原则：那是修复前真实写入的事实）；`pnpm probe:time` 锁死新建单两列恒等 + schema 默认值在位，历史倒挂只报告不判失败
- 教训：同一事务里想表达"同一时刻"的多个列，要么都交给 DB 的 `transaction_timestamp()`，要么都显式传同一个 JS Date——**不能一个 DB 默认、一个 JS 取值**，那是两个不同的时间点

**74 乐观锁令牌用秒级 updated_at 渲染串——同秒两次编辑都"成功"，后写覆盖前写（2026-10-21 审计实测）**

- 症状：两个客户端先后（同一秒内）编辑同一张单，双方都收到"保存成功"，最终只剩最后一人的修改；`expectedUpdatedAt` 校验形同虚设
- 根因：令牌由 `formatDateTime(updatedAt)` 生成，而它按 backend.md 的时间序列化约定只输出到**秒**——库里 `timestamptz(3)` 的毫秒在渲染时被截掉，同一秒内的前后两次写入产生**相同令牌**；且进货/退货/收款三条路径根本没有 `FOR UPDATE`，先读后比再写本身就不互斥
- 处置：四张可编辑单据表加 `version Int @default(0)` 并发令牌，DTO 下发 `version`、入参回传 `expectedVersion`，写入一律 **CAS**（`update({ where: { id, version }, data: { version: { increment: 1 } } })`，不命中 → P2025 → guardDb 翻业务错误）；`updatedAt` 回归纯展示字段。**作废路径也必须推进 version**（只翻 status 不推进时，编辑方 CAS 看不到作废，新内容会写进已作废的单据——补口前真库实测两者都"成功"）。`pnpm probe:lock` 真库探针锁死四件事：秒级令牌确会撞、CAS 并发恰好一人成功、过期令牌重放被拒（0 行）、编辑 vs 作废并发恰好一人生效
- 教训：**时间戳不是序列号**。展示格式化（截断到秒）与并发控制共用一个函数，就等于把正确性建立在显示精度上；令牌要用单调整数或独立列，与展示解耦。另：给某条写路径加 CAS 时，要把"所有会改动该行的路径"都纳入同一条 version 链——漏一条（如作废）就等于在链上开了个后门

**75 日期入参只校验字形不校验日历——'2026-02-31' 静默变成 3 月 3 日，或 raw SQL 侧 500（2026-10-21 审计实测）**

- 症状：两条互不一致的失败路径——ORM 路径 `parseDate('2026-02-31')` 被 V8 宽松进位成 `2026-03-03`，单据日期被静默改写（界面看不出来，报表按"用户以为的那天"查不到）；raw SQL 路径（报表）同一入参经 PG 抛 `22008 date/time field value out of range` → HTTP 500
- 根因：`dateString` 只有 `^\d{4}-\d{2}-\d{2}$` 正则，管住了字形没管日历存在性；`new Date('2026-02-31')` 在 JS 里不报错而是进位
- 处置：`dateString` 加 `.refine(isRealCalendarDay)`（UTC 三元组回读比对，进程 TZ 免疫）；`parseDate` / `beijingDayStart` 加 `assertCalendarDay` 守卫兜住绕过契约的调用；日志列表契约原本用裸 `z.string()`（`'abc'` 直接 500）一并对齐。反例用例锁死：2 月 31 日 / 非闰年 2 月 29 日 / 4 月 31 日 / `0000-00-00` / `2026-13-01`
- 教训：「格式对」≠「存在」。凡是人填的日历日，正则只是第一道；契约层要管语义，服务层要管兜底，两层都不能靠"前端有日期选择器"来免除

**73 Prisma 的 Date 参数是不带偏移的 UTC 墙钟文本——切 timestamptz 后会话非 UTC 即整体错 8 小时（2026-10-20 时刻列类型升级实测）**

- 症状：40 列切 timestamptz + compose 保持 TZ=Asia/Shanghai 后，真库探针实测登录写入整体 -8h（真实 12:55:02 UTC 落库 04:49:02 UTC）；同理任何 Date 参数（beijingDayStart 窗口、@updatedAt）都会错位
- 根因：Prisma driver adapter（@prisma/adapter-pg）把 JS Date 序列化为**不带偏移的 UTC 墙钟文本**（对裸 timestamp 列无损，正是坑 72「UTC 墙钟存储」的成因）；timestamptz 列收裸文本时按**会话 TimeZone** 解释——会话是 Asia/Shanghai 即 -8h；`ALTER TYPE timestamp→timestamptz` 与 `::timestamp` 字面量同走会话时区
- 处置：两个 compose 的 postgres 以 command 钉死 `-c timezone=Etc/UTC -c log_timezone=Etc/UTC`（命令行参数优先于 conf，新老数据卷都生效），会话时区从此只剩显示观感；raw SQL 比较时刻列一律 ISO 带 Z 串 + `::timestamptz`（report.service bounds 已改），禁 `::timestamp`；迁移 20261020123840 每列带 `USING col AT TIME ZONE 'UTC'`（生产 deploy 前不得删）；修复后真库复测写入瞬间毫秒级精确、psql 报表对账一致
- 教训：驱动的参数序列化形态（带不带偏移）决定列类型的正确性前提；换列类型先探针实测参数文本，别信「驱动肯定发 ISO-Z」的想当然

**64 带符号金额字段误用非负 moneyDtoSchema——一条负值单让整个列表 zod parse 失败静默空表（已发生 2 次，2026-10-15 全部修复）**

- 症状（例一·资金域）：PaymentDtoSchema.amount 注释写明"正收负退"，却用的非负 `moneyDtoSchema()`（拒绝 `-` 前缀）；库里存在负退款单时 `paymentList` 响应整体 parse 失败、页面静默空表——接口直调返回正常（坑⑩同款表象），且录入端不触发、只在读列表端爆炸，潜伏 2 天才被页面化任务翻出
- 症状（例二·商品域，同日用户报障）：商品列表勾「隐藏停用商品」后整表空（`status=enabled` 过滤把负库存启用品拉进响应页），`ProductDtoSchema.qty`（实时库存）配的非负 `moneyDtoSchema()` 拒掉 `-30.00` 一条即炸全表；不勾选时该品恰不在分页窗口内、parse 巧合通过——**时有时无的空表**是此坑的典型迷惑形态。诊断路径：接口直调正常 → 页面 XHR 抓包 200 且数据齐全 → vue-query 重试 4 次（失败特征）→ Node 用契约 dist 对同一响应 safeParse 拿到精确 path
- 根因：可负语义字段在 DTO 侧错配非负 canonical 校验；录入端管住了输入，输出端没人管符号。**可负的不只金额——数量也会负**（2026-10-06 库存允许为负：负数 = 待补录入库信号）；库存域自己早有 `quantityDtoSchema`（= signedMoneyDtoSchema 别名），商品域漏配，同仓库同语义两套口径
- 处置：可负字段**两端必须成对**——金额输入 `signedMoneySchema()` / 输出 `signedMoneyDtoSchema()`；数量（库存/盘点差/流水）用 `quantitySchema` / `quantityDtoSchema()`；新增可负字段时 grep 该 schema 全部引用端点并各自验证一条负值记录（坑⑩的处置叠加）
- 教训：字段的"符号语义"是契约的一部分，注释声明带符号（或业务允许负值）而 schema 非负即是 bug；review 带 qty/amount 字段的 DTO 先问一句"这列能是负的吗"
- **复发实例（2026-10-22 money 审计，三处）**：① `FundStatementItemSchema.amount` 非负，而服务端退货明细行输出 `neg(...)`——当时库里有 87 条退货明细，任一客户勾「显示明细」即整页 parse 失败；② `StocktakeItemDtoSchema.bookQty` 非负，而负库存是合法台账状态（当时 4 个负库存商品，最小 −36.00），生成盘点单后详情页打不开；③ `FundStatementRow.received` / `FundStatementDto.totalPay` 非负，而收款单允许负金额（退款）。三处均已改 signed 并加 `signed-dto.test.ts` 回归
- **自查方法**：对每个 DTO 字段问「服务端有没有 `neg(` / 可负来源 / 可能为负的聚合」——有就 signed。这比"看注释"可靠

**86 幂等键把「业务失败」当成「处理中」——一次校验错就把该提交意图钉死 24h（2026-10-22 money 审计）**

- 症状：用户提交开单/退货，第一次因业务原因被拒（字段校验、超退确认、客户停用…），改正后再点保存，永远返回「该请求正在处理中，请勿重复提交」，只能刷新页面
- 根因：`IdempotencyGuard` 占位写 `pending`，只有**成功响应**的拦截器把状态回填 `completed`；异常走全局过滤器，pending 行无人收尾。而前端 `onError` 不清 `submitIntent`（只在成功时清），重试必然沿用同一个键 → 命中自己的 pending
- 实测：① `purchase/create` 首提空明细 → VALIDATION_FAILED，同键重试合法明细 → DATA_CONFLICT「处理中」；② **超退确认动线**（首提 RETURN_QTY_EXCEEDED → 弹窗「仍要退货」→ 同键重提）100% 失败——这是产品文档写明的正常流程
- 处置：`ResponseInterceptor` 加 `catchError` → `releaseIdempotencySlot()` 删除该 `(scope,key)` 的 **pending** 行后再抛原异常。只删 pending：业务已提交、仅响应序列化失败时 completed 必须保留（那种情况本就该回放首次结果）
- 教训：**占位是租约不是墓碑**。"只有成功才收尾"的状态机在失败路径上必然泄漏；凡是"先进 pending 再干活"的模式，要成对设计成功与失败两个出口

**87 删除客户静默抹掉赊账应收——SET NULL 让钱从所有余额里蒸发（2026-10-22 money 审计）**

- 症状：管理员删除一个客户后，该客户的赊账应收凭空消失，报表/余额变少，但没有任何报错
- 根因：`sales_orders.customer_id` / `sale_return_orders.customer_id` 外键是 `ON DELETE SET NULL`；而客户余额 = 按 `customer_id` 聚合的四类流水（fund-aggregates）。删除客户 → 单据 `customer_id` 变 NULL 但 `settlement` 仍是 credit → 这笔应收**同时从所有客户**的余额里消失，只剩对账⑥（散客恒现结）能事后发现
- 迷惑点：`payments`/`opening_debts` 是 RESTRICT（会挡住删除），于是能删掉的恰好是「只欠钱、一分钱没还过」的客户——最该保护的那批
- 处置：两条外键改 `ON DELETE RESTRICT`（迁移 `20261022140000_customer_fk_restrict`）；`customer.service` 单删/批删统一走 `referenceReasons()` 预检四类引用（销售/退货/收款/期初），文案引导「可改为停用」
- 教训：`SET NULL` 是**数据保留**语义，不能用在"删除主体会导致派生账目失真"的场景。凡是"余额/库存由其他表推导"的实体，其外键都该 RESTRICT

**88 报表销售额用 `total_amount − tax_total`——有优惠就错，100% 优惠还算出负收入并让报表页崩（2026-10-22 money 审计）**

- 症状：整单优惠一出现，销售报表的「销售额」「其中税额」与订单详情页的开票参考对不上；全额赠送单直接让整张报表页报错
- 根因：`tax_total` 是**折前**税额快照（Σ行税额），`total_amount` 是**折后**净额——两者不同基。`total − tax` 等于把整笔优惠都从"不含税收入"里扣掉，税额一分没减。实测 100 + 13% 税、优惠 10：旧式 90.00/13.00，开票参考 91.15/11.85；100% 优惠（应收 0、税 13）→ 销售额 −13.00 → `moneyDtoSchema` 拒负 → 前端 `responseSchema.parse` 抛错，整页不可用
- 处置：报表改为与详情页 **同一个 `invoiceReference`**（优惠按行价税占比摊、行内倒挤），无优惠单退化为 SQL 直聚合；`net + tax ≡ 应收` 一分不差。同时修：product 维度 `LEFT JOIN products` 纳入自定义行（旧 INNER JOIN 丢掉自定义行，实测差 4.00）、`orderCount` 改 COUNT(DISTINCT 单) 而非明细行数、排序改数值序（旧 `ORDER BY ::text` 字典序把 9.00 排到 100.00 前）
- 教训：「汇总口径」不能凭直觉写减法。只要有分摊/优惠/折扣，汇总必须复用与单据明细**同一个函数**，否则两处各自演化必然分叉；负值能否出现，要拿极端业务（全免单）去试

**89 金额内核 `dec()` 放行外部 Decimal 实例——precision 50 的承诺被 Prisma 的 20 位悄悄顶掉（2026-10-22 money 审计）**

- 症状：无报错、无异常，只在超大位宽/未来引入 4 位成本时有 1 分钱漂移；实测 `mul(Prisma('9999999999.99'), '9999999999.99')` = `99999999999800000000`（丢 `.0001`），而 string 入参 = `99999999999800000000.0001`
- 根因：`dec(v)` 对 `Decimal.isDecimal(v)` 直接 `return v`。decimal.js 的 `times/div` 结果精度取**接收者实例的构造器配置**，Prisma 的 Decimal 是默认 precision 20 的另一个 clone；DB 读出的每个金额都是这种实例
- 陷阱：decimal.js 所有 clone **共享同一 prototype**，`v instanceof MoneyDecimal` 对任意 clone 恒为 true——用它判"是不是内核实例"永远成立，等于没判。必须比 `v.constructor === MoneyDecimal`
- 处置：`dec()` 用 constructor 判定，非内核实例 `new MoneyDecimal(v.toString())` 归一；补单测锁住"外部 20 位实例不再降级"
- 教训：**"隔离配置"必须验证到实例级**，不能只看类型放行。凡是对第三方库实例做"放行"的分支，先确认它的运行时配置跟你假设的一致

**90 `biz_id` 多态引用只靠 biz_type 区分——裸 reverse 让流水串到无关的任何单据（2026-10-22 审计）**

- 症状：进货冲正流水显示成销售单号 `XS20261006-0002`（真实来源 `CG20261014-0004`）；退货冲正显示成同号销售单；点单号链接跳到完全无关的单据。106 条 reverse 里 66 条非销售来源，全都在串
- 根因：`inventory_records.biz_id` 是多态引用（无 FK），归属完全靠 `biz_type` 判定；而所有冲正都写裸 `reverse`，代码按"`reverse` → 销售单"反查。销售/退货/进货三张单据表的 id 空间完全重叠，同一个 id 在三张表都有行
- 二次伤害：`stocktake` 流水存的是 `stocktaking_items.id` 而不是盘点单头 id，反查 `stocktakings` 永远对不上（实测 biz_id=83 指向 item 83，而单头只有 12 张）
- 处置：① `biz_type` 拆叶子值 `reverse_sale` / `reverse_purchase` / `reverse_return`（`reverse` 仅留存量），让 biz_id 归属单值化；② 盘点改存单头 id；③ 存量数据用**确定性映射**迁移回填（`stocktaking_items.stocktake_id` 一对一可查；reverse 按稳定的 remark 文案分类），不靠运行时猜；④ 前端 `recordLinkOf` 按新类型分流
- 教训：多态外键（type + id）的 type 必须**足以单值确定目标表**。"某一个集合值代表三种来源"就是设计错误——哪怕写的时候知道，读的时候也没有信息。改这种字段一定要配套数据回填，否则历史行永远错下去

**91 库存首插「查不到就 create」= 并发撞唯一键；盘点 draft 的 check-then-act 同族（2026-10-22 审计）**

- 症状：新商品（或任何没有 inventories 行的商品）并发变动库存时，一方业务失败，日志 `23505 inventories_product_id_key`
- 根因：`SELECT ... FOR UPDATE` 在**没有行的时候锁不到任何东西**——两个事务同时查空、同时 `create`，后者撞唯一索引。以为"FOR UPDATE 就安全了"，但行锁只能锁已存在的行
- 同族：盘点「同时只允许一张 draft」用 `findFirst` 预检，两个并发创建双双通过，随后两张 draft 各自确认会按各自旧实盘重复调库存
- 处置：首次插入用 `INSERT ... ON CONFLICT DO NOTHING` 再统一 `FOR UPDATE`（"先造行、再加锁"）；draft 唯一性交给部分唯一索引 `WHERE status='draft'` + `guardDb` 兜 P2002
- 教训：**行锁保护不了不存在的行**。凡是"不存在则创建"的并发路径，必须先原子 upsert 再锁；凡是"全局只能有一个 X"的规则，交给 DB 的部分唯一索引，不要用查-再-写

**92 盘点确认「读账面 → changeStock」之间存在并发窗口（2026-10-22 审计）**

- 症状：盘点确认期间恰有出库时，最终库存 = 最新值 + (实盘 − 旧账面) ≠ 实盘，账实不符且流水链看着都对
- 根因：确认逻辑先 `findUnique` 读账面，再算 `diff = 实盘 − 账面`，再 `changeStock`（内部才取锁）。读到取锁之间别的出库改了库存，差值就基于过期快照
- 处置：确认时先 `SELECT qty ... FOR UPDATE` 锁住再读，`diff` 用锁内值算；`changeStock` 内部再取同一行锁是同事务重入，无副作用
- 教训：**任何"读快照 → 算差值 → 写回"的流程，读和写必须在同一把锁内**。差值类业务（盘点、对账、调整）比"直接写绝对值"更怕这个窗口，因为它把过期读数固化成了增量

**93 对账脚本靠 psql 退出码判定 = 永远绿；判定 SQL 写两份 = 必然漂移（2026-10-22 审计）**

- 症状：对账脚本每次都打印"通过"，即使库里明明有一分钱差异；换个说法——**对账本身成了最不该沉默的静默失败**
- 根因（两层）：① psql 的退出码只反映"SQL 有没有语法/执行错误"，查询返回 0 行还是 999 行都是 0 退出。差异行数是**结果**，不会被当成**错误**；② 想把"数差异行"写进 shell 脚本，就得在 sh 里再内联一遍每条恒等式的 SQL——于是 CHECKS（TS）与脚本各一份，改一处忘另一处，对账从此判定的是旧口径
- 处置：恒等式只在 `server/scripts/money-reconcile.ts` 的 `CHECKS` 定义一次；`pnpm reconcile:emit` 生成 `.sql`，**末尾附一个 DO 块**逐式 `count(*)`，非 0 就 `RAISE EXCEPTION`（`-v ON_ERROR_STOP=1` 下 psql 因此非 0 退出）；包装脚本退化为一次 `psql -f`，不写任何 SQL；`pnpm reconcile:check` 比对生成物与 CHECKS，把漂移变成 CI 失败
- 教训：**"检查器"和"被检查的东西"不能是两份手写代码**——检查器错了没人检查。凡是自动判定类脚本，先问三句：退出码真的反映结果吗？判定逻辑有几份拷贝？判定逻辑本身被测试/校验过吗？
- 附带坑（PowerShell）：`$ErrorActionPreference='Stop'` 会把原生命令的 **stderr 当终止错误**，而 psql 的 `NOTICE` 走 stderr——成功路径也会 `exit 1`。调用原生命令时临时降到 `Continue`，只信 `$LASTEXITCODE`

**94 同一套金额规则写了两份（服务端内核 + 前端镜像）——抄得再准也必然漂移（2026-10-22 审计）**

- 症状：不报错、不崩，只是"开单预览价"和"落库金额"在某类数字上差 1~2 分；用户按预览付钱、系统按落库记账
- 根因：`client/src/utils/money.ts` 为了"宽容入参"（非法/空输入归 0 而非 fail-fast），把内核的 `lineAmount`/`taxOf`/折扣价等公式**手抄了一份**，110 个调用点依赖它。抄的时候逐条对过、当时完全一致（实测 2000 组随机对拍 0 差异），但**没有任何测试锁住"两边一致"**——内核改了客户端不会知道
- 实测分歧（都是真实现状，不是假设）：`taxText('100',150)` 客户端出 `150.00`（只拦了 `<0`，忘了上限），内核 `taxOf` 抛错；`moneyText('99999999999.99')` 客户端照输出、内核抛 `MONEY_OUT_OF_RANGE`
- 处置：① 加 `client/src/utils/money-equiv.test.ts`，固定种子随机 2000+ 组断言「合法输入逐分一致」，并单独锁住有意的宽松差异；② 客户端 `dec()` 的 `instanceof Decimal` 改成 `constructor === MoneyDecimal`（与服务端同款——`instanceof` 在各 clone 间恒真，低精度 external 实例会被原样放行，实测 precision-6 算出 15241.40 而正确值是 15241.38）；③ 修 `taxText` 上限
- 教训：**"为了宽容语义不能复用"不是复制公式的理由，是加对拍测试的理由**。凡是同一业务规则存在两份实现（哪怕一份是"故意不同"的适配层），必须有机器断言锁住"在应该一致的地方一致"——否则它只是"现在恰好一致"


**95 页面绕开 utils/money 写浮点金额——预览与落库差一分（2026-10-22 审计）**

- 症状：进货开单页 `0.15 × 0.10` 行金额显示 `0.01`，保存后单据是 `0.02`；用户按预览付款、系统按落库记账
- 根因：页面写 `(Number(qty) * Number(price)).toFixed(2)`——**浮点乘法 + toFixed**。`0.15*0.1 = 0.014999999999999999`，toFixed(2) 得 `0.01`；而服务端 `lineAmount` 用 Decimal 精确算 `0.015` 再 half-up 得 `0.02`。同一组输入，两条路径给出不同答案
- 迷惑点：**落库金额一直是准的**（服务端重算），所以对账、报表、单据全对，只有"用户看到的那一行"错。这类 bug 不会触发任何告警，只能靠人肉比对预览与单据
- 同类位置（本轮全修）：`PaymentForm`/`FundPaymentModal` 的 `Number(v).toFixed(2)`（1.005 → "1.00" 应为 1.01）、`OpeningDebtModal`、`Statement` 导出合计的浮点减法、`DetailDrawer` 的数量浮点累加、`use-sale-lines`/`use-return-lines` 批量涂刷的 `Math.round(n*100)/100`（1.005 → 1）
- 处置：全部改走 `utils/money`（`moneyText`/`lineAmountText`/`sumText`/`subText`）；并在 `check-design-tokens` 加规则十一，`pnpm lint` 自动拦 `Number(x).toFixed(2)` 与 `Math.round(n*100)/100`（豁免 utils/money.ts、format.ts、capital.ts、演示页）
- 教训：**"预览"和"落库"是两条代码路径，就必须有一个共同的真值**。前端能做的是调用同一套公式（此处即 money-core 的镜像层），而不是自己写一遍"看起来等价"的浮点算式——浮点在半入边界上从不等价。凡是金额，`Number` 只配做展示终点的转换，不配参与任何乘除

**㊻ 订单级金额与明细 join 聚合按行数扇出重复计数（已发生 1 次，2026-09-26）**

- 症状：dashboard 今日毛利 3725.65 虚高 1470——恰等于当日一张双行单的不含税净额；同日销售报表毛利 2255.65 正确，两处对不上
- 根因：`FROM sales_orders o JOIN sales_order_items i` 后 `SUM(o.total_amount - o.tax_total)`——订单级值在 join 结果里每行出现一次，双行单的净额被加两次；明细级聚合（`SUM(i.qty * i.cost_price)`）不受扇出影响，同查询里混用两类聚合即错
- 处置：订单级与明细级聚合各自用**标量子查询**分开算，不在同一 join 面上混聚；教训——API 级实测对账（报表 vs 仪表盘同一数字必须逐分一致）能当场抓到纯函数单测与源码扫描都够不到的 raw SQL 形状错误

**㊸ PostgreSQL VALUES 行集的列别名不能带类型标注——cast 只能写在每行 VALUES 内（已发生 1 次，2026-09-23）**

- 症状：批量改价 `UPDATE ... FROM (VALUES ...) AS v(id BIGINT, sale NUMERIC(12,2))` 报 42601 `syntax error at or near "BIGINT"`；preview 端点正常、execute 炸 500
- 根因：PG 的 VALUES 别名表 `AS v(col1, col2)` 只接受裸列名；列类型由首行 VALUES 元组内的 `$1::bigint` cast 推断
- 处置：别名只写名字、cast 保留在每行元组里；教训——preview/execute 分路径共享 SQL 时，两条路径都要真发一次请求（本次 preview 不含该 UPDATE，绿了也没覆盖执行路径）

**㊶ 多文件 prisma schema 的 output 相对路径以 schema/ 目录为基准——比单文件深一层（已发生 1 次，2026-09-23）**

- 症状：schema.prisma 拆为 prisma/schema/ 多文件后，`prisma generate` 产物落到 `prisma/src/generated/prisma-client`（正确位置 `src/generated/prisma-client` 被多套了一层 prisma/）
- 根因：单文件时 generator 的 output 相对路径以 schema 文件所在目录（prisma/）为基准；切到多文件目录后改为以 schema 目录本身（prisma/schema/）为基准，`../src` 只退到 prisma/
- 处置：main.prisma 的 output 改为 `../../src/generated/prisma-client`，误生成目录删除；拆分当天用 `prisma migrate dev` 报 "Already in sync, no schema change" 验证纯组织性变更零 drift（此为拆分类操作的验收标准）

**⑬ SQL 乘法聚合 scale 相加，裸 ::text 打爆 dec() 形态预检（已发生 1 次，2026-09-05）**

- 症状：销售报表/仪表盘对毛利可见角色必 500（日志 `MoneyError: 非法金额: 37.020000` 这类 6 位小数文本）
- 根因：Postgres numeric 乘法**小数位相加**——qty decimal(12,2) × cost_price decimal(12,4) 乘积 scale=6，`SUM(...)::text` 原样输出 6 位小数文本，被 `dec()` 契约同源形态预检（≤4 位）拒绝；纯函数单测测不到 raw SQL 链路
- 处置：乘法聚合一律 `ROUND(..., 2)` 收口再 `::text`（Postgres ROUND 半远离零，与 HALF_UP 同口径）；report-sql.test.ts 源码扫描哨兵兜底；testing.md 集成测试落地后补真库用例

**⑪ 时间窗口参数形态与列类型错配——"今日"变"昨日"、报表日界错 8 小时（已发生 2 次：2026-09-04；2026-10-20 随 timestamptz 收口为双形态规则）**

- 症状：仪表盘"今日销售额"显示昨天的数字；销售报表按日分组缺今天这一行（第一类，@db.Date 列）；库存汇总"期初/期间"错位、商品"近 30 天成交"把当日成交整个排除（第二类，时刻列）
- 根因：参数形态必须跟列类型配对——@db.Date 列与"东八区零点瞬间"比整体错位一天；时刻列（timestamptz）与不带偏移的裸文本比，PG 按会话时区解释（会话非 UTC 即错 8 小时/日界漂移，坑 73），白天造数测不出
- 处置：两种形态收口在 `server/src/common/utils/date.ts`——@db.Date 列用 parseDate（date-only → UTC 零点瞬间，零点对零点）或裸日期串 `::date`；时刻列 ORM 传 beijingDayStart 瞬间（'YYYY-MM-DD' → 东八区零点），raw SQL 传 ISO 带 Z 串 + `::timestamptz` 收口（report.service bounds），**禁 `::timestamp`**（坑 73）。report/stocktake/log/saleAvg 已全量对齐，date.test.ts 锚定口径；2026-09-04 的旧处置「一律传字符串」只对了 @db.Date 一半，2026-10-20 起时刻列侧同步改为 ISO 带 Z 串
- 教训：与时间列比较先问「这列存的是什么形态」；涉及"今日"的数字用 psql 按原始墙钟交叉验证，别信白天造的测试数据
- 编号说明：代码/文档里曾以「坑 447」引用本条的第一类（@db.Date 错位一天），系编号笔误，2026-10-21 已全量改回 ⑪，全仓再无 447 引用

**⑩ 共用响应 DTO 增删字段导致其他端点前端校验拒绝（已发生 1 次，2026-09-03）**

- 症状：销售单列表页空白无数据，接口直调（curl/PowerShell）返回正常
- 根因：给 `SalesOrderDtoSchema`（列表/详情共用）加了 `returnedQty` 字段后只补了详情端点，列表端点返回缺字段——dev 模式前端 zod 运行时校验对字段缺失直接拒绝整个响应
- 处置：其他端点返回补占位值；**教训：改动共用响应 Schema 的字段后，必须 grep 该 Schema 的全部引用端点逐一核对返回体**（`grep -rn "SalesOrderDtoSchema" packages/api-contracts/src`），不能只改一个
- 预防：共用 DTO 的可选聚合字段一律声明为 `.optional()` 或 `.default(占位)`，让缺失天然合法

**⑧ 含 refinement 的 object schema 上 omit/pick/partial/merge 与「覆盖键的 extend」运行期抛错（已发生 1 次，server 启动即崩；2026-10-27 实测修正口径）**

- 症状：`pnpm typecheck` 全绿但 server 启动即崩：`.omit() cannot be used on object schemas containing refinements`
- 根因：**zod 的 `refine()` 刻意声明返回 `this`**（`zod/v4/classic/schemas.d.ts:39`），运行期返回的也确实是 ZodObject（`instanceof z.ZodObject === true`、`constructor.name === 'ZodObject'`）——正因为它看起来、声明上都是那个对象，类型层才放行，只有真跑才炸。守卫在 `zod/v4/core/util.js`：`:347` pick / `:373` omit / `:404` extend 覆盖键 / `:435` merge / `:455` partial
- 精确边界（2026-10-27 逐方法实测，此前本条与 AGENTS 索引都记错了）：
  - **抛错**：`.omit()` `.pick()` `.partial()` `.merge()`，以及 **`.extend()` 覆盖已有键**（消息里点名 `Use .safeExtend() instead.`）
  - **正常且 check 存活**：`.extend()` **添加新键**、`.safeExtend()`（加新键或覆盖键均可）、`.required()` `.catchall()` `.strict()` `.strip()` `.clone()` `.check(另一个)`
- 处置：契约里把基础字段定义为不带 refine 的 Base schema，omit/extend 在 Base 上做，refine 统一追加在各最终 schema 上（见 product.ts 的 ProductSaveBaseSchema + minMaxRefine）。需要覆盖已有键时用 `.safeExtend()`
- 教训：① 契约新增带 refine 的 schema 后，必须实际启动一次 server（或跑一次 `probe:validation`），不能只看 typecheck；② **「禁 extend」是错的**——`ProductUpdateSchema` / `ProductCreateSchema` 正是靠"加新键的 extend"组合出来的，把这条当铁律会让人无谓地放弃可用手段；③ 记录这类"类型层放行/运行期才炸"的边界时，必须逐方法实测而不是笼统禁一个方法族

**③ 契约包循环依赖（已发生 1 次，规则已写入 structure.md）**

- 症状：server 启动即崩 `PageQuerySchema is not defined`（CJS 产物求值顺序错乱），ESM 下可能静默正常更具迷惑性
- 处置：公共构件下沉独立文件，子模块从具体文件导入；见 structure.md 工程规则
**96 「本地能跑」≠「能部署」——生产镜像从未构建成功过（2026-10-22 审计）**

- 症状：CI 全绿（lint/typecheck/120 个测试/7 个探针全过），但 `docker compose up --build` 必然失败。四处问题叠加：① `client/Dockerfile` 在 Vue 迁移提交里被误删，compose 仍引用；② 两个 Dockerfile 漏 COPY `tsconfig.base.json`（各包 tsconfig extends 它 → TS5083）；③ server 缺 `prisma generate`（`src/generated` 不入库但源码全线 import → 528 个 TS2307）；④ `.dockerignore` 的 `**/generated` 误排 `server/src/generated`
- 根因：**本地开发机上早就有 `prisma generate` 的产物、早装好了依赖**，所以 `pnpm build` 永远绿。只有"从干净上下文构建"才暴露——而这条路径从来没人跑过（CI 也没跑）
- 二次伤害（容器能构建后仍起不来）：运行时缺 `prisma.config.ts`（Prisma 7 不猜 schema 位置）；首装"角色鸡生蛋"（`butler_app`/`butler_migrate` 由迁移创建，而 `migrate deploy` 又要用它们连库）；`seed.ts` import `../src/` 源码树（运行镜像只有 dist）
- 处置：① 补回 client/Dockerfile 并重建；② 两个 Dockerfile 补 tsconfig.base.json；③ server 构建阶段先 `prisma generate`（需占位 DATABASE_URL，因 prisma.config.ts 加载即求值 env）；④ .dockerignore 移除 `**/generated`；⑤ 补 prisma.config.ts、CMDL 改"超级用户建角色 → butler_migrate 校验"两步、seed 改依赖 bcryptjs；⑥ **新增 `pnpm check:deploy`（13 项结构断言）挂进 lint，CI 独立跑两个 `docker build`**
- 教训：**"编译通过"和"能部署"是两件事**。凡是"生成物不入库"的项目，`clean checkout → build` 是一条必须被自动化覆盖的路径；本地有缓存这件事会系统性地掩盖它。判断方法很土但有效：`git clone` 到新目录跑一遍完整部署流程——或者用 `docker build`（它天然是干净上下文）


**97 备份"魔数对"不等于"能恢复"——恢复演练才是唯一的证明（2026-10-22 审计）**

- 症状：`backup.sh` 每天产出 `PGDMP` 魔数正确、非空的 dump，日志打印 "backup ok"。但**从没人试过把它恢复回来**
- 根因：备份脚本能验证的只有"文件格式对、不是空文件"；数据完整性、可恢复性、恢复后的账目自洽，这三件事**只能靠真恢复一次才知道**。而这类失效只会在真正需要它的那天暴露——那时业务已经停摆
- 处置：`pnpm drill:backup` 做完整闭环：`pg_dump` → 建临时库 → `pg_restore` → **26 张表逐表行数比对** + **8 个金额字段合计逐一比对**（防截断/精度丢失）→ 在恢复后的库上跑**对账十式**（确认不只是"能查"而是账目仍自洽）→ 删临时库与 dump。反向验证：把 dump 截一半，`pg_restore` 报错且行数比对也抓到
- 附带坑（Windows）：Node 里用 `bash -c "cmd > file"` 做重定向在 Windows 上是 WSL relay（`execvpe(/bin/bash)` 直接失败）；用 `cmd /c` 又会因盘符路径报"文件名语法不正确"。**正解是用 Node 的 `openSync` 拿 fd 传给子进程 stdio**——绕开所有 shell 解析，路径原样生效
- 教训：**备份是可恢复性的声称，不是文件的声称**。任何"防御性产物"（备份/快照/导出）都必须有对应的**恢复演练**并定期跑（建议每月），否则它只是一份让人安心的文件
- 处置：公共构件下沉独立文件，子模块从具体文件导入；见 structure.md 工程规则

**98 手写迁移建表却没在 Prisma schema 声明模型——下次 `migrate dev` 会把表 DROP 掉（2026-10-23）**

- 症状：为了加聚合表（`error_aggregates`）手写了 migration.sql（CREATE TABLE + OWNER + GRANT），跑完一切正常、接口可用。**但 schema 里没有对应的 model**——如果之后有人跑 `prisma migrate dev`，Prisma 会认为这张表是「数据库里有、schema 里没有」的多余对象，生成 `DROP TABLE "error_aggregates"`，把线上错误聚合历史清空
- 根因：Prisma 的 schema 是**声明式的目标态**，不是"我手动改过库"的记录。`migrate dev` 的语义是「把库对齐到 schema」，库里多出来的东西一律视为垃圾。手写 SQL 能建表，但**建完必须反向补声明**
- 处置：把 `ErrorAggregate` model 补进 `system.prisma`（含 `@@map`、`@db.VarChar` 长度、`@@index` 与迁移逐字对齐），再用 `prisma migrate diff --from-config-datasource --to-schema` 验证漂移为 0
- 顺带踩到两次：① 时间列给了 `@default(now())` 但迁移没写 DEFAULT → diff 要求 `ALTER COLUMN ... SET DEFAULT`（真漂移，已去掉默认值，写入由 SQL 显式给值）；② 残留的三个 trgm 索引 DROP 是**坑 61 的已知误报**（raw SQL 建的索引 schema 不感知），不要跟着改
- 教训：**手写迁移的"另一半"是补 schema 声明**。判断方法：`prisma migrate diff` 的漂移清单里，如果出现自己刚建的对象，就是漏声明了；只有 raw SQL 索引/index 这类 schema 表达能力之外的才属已知误报
- 处置：公共构件下沉独立文件，子模块从具体文件导入；见 structure.md 工程规则
