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

1. **API 全 POST**：`POST /api/<模块>/<动作>`；GET 例外仅 `/api/health`，不设其他例外
2. **响应协议四字段**：`{ code, message, data, details? }`；401/403/500 保留真实状态码
3. **错误码用 `ERR.*` 常量**（嵌套组织、叶子值扁平），禁止散写字符串
4. **跨端常量唯一来源 = api-contracts**（constants.ts 等），前后端禁止散写字面量；金额域常量/口径的物理源在 @butler/money-core（契约包再导出）
5. **契约包内部禁止循环导入**：公共件下沉独立文件，一律从具体文件导入，不从 index 导入
6. **schema 只在 api-contracts**：前后端 import，禁止复制粘贴
7. **库存唯一入口**：改动库存必须走 inventory 服务（事务 + 行锁 + 流水），禁止直写 inventories 表
8. **只增不改表**：inventory_records / operation_logs 仅 INSERT/SELECT
9. **计算收口**：库存/金额合计由服务层计算，前端不传不存计算结果
10. **作废仅管理员**；未作废单据随时可编辑（系统自动冲正修正）
11. **时间序列化**：后端输出格式化字符串（`YYYY-MM-DD HH:mm:ss`），前端纯展示不转换
12. **权限**：接口层 Guard 按权限码校验，不信任前端；商品进货价按角色过滤输出
13. **竞态防线（B7）**：check-then-act 不是正确性保证——Prisma 写操作包 guardDb() 兜 P2002/P2025，唯一性交给 DB 唯一索引，业务路径禁用 findUniqueOrThrow

## 命令速查

```bash
pnpm dev              # 四包并行（money-core watch + contracts watch + server:3300 + client:5700）
pnpm lint / typecheck # 全 workspace 检查（提交前必跑）
pnpm test:tz / probe:tz / probe:lock / probe:time # 时区双跑单测 / 真库日界 / 乐观锁 CAS / 时刻列语义（后三者需 dev PG）
pnpm ci # 全量门禁：build 契约/金额包 + prisma generate → lint/typecheck/test:tz/probe:tz/probe:lock/probe:time（推库前必跑）
pnpm e2e pro-table / e2e:visual / e2e:sale-search / e2e:return-flow / e2e:pos-tax # 护栏族（组件回归 / 视觉基线 / 销售检索语义 / 退货流程 / POS 开票列）；用例数与前置条件见 testing.md，除 pro-table 自包含外均复用真实 dev 环境（5700/3300/PG）
pnpm tokens:build     # tokens/registry.ts → theme-vars.css + theme-bridge.css（dev 下 vite 插件已自动跑；忘跑会被 lint 拦）
pnpm db:up / db:down  # 开发库 PostgreSQL 17（docker-compose.dev.yml）
pnpm --filter @butler/api-contracts build   # 契约包改动后构建（server 需重启）；money-core 同理（pnpm --filter @butler/money-core build）
cd server && pnpm exec prisma migrate dev --name xxx   # 建表/改表（非交互环境用 --create-only + deploy）
cd server && pnpm exec prisma db seed                   # 系统初始化数据（角色/admin）
```

## 已知坑索引（每条一行：编号 症状 → 处置；全文见 `docs/pitfalls.md`，编号沿用、组内新→旧。只收录现行有效条目，消费面已退役的留在 pitfalls 并标「已退役」）

**环境与工具链**
- 72 时区正确性不依赖进程 TZ（渲染/单号/日界曾走进程本地 getter，生产容器 UTC 即全员慢 8h）→ date.ts 固定 +08 渲染 + beijingDayStart 日界折算；存储侧已 timestamptz 类型级根治（见 73）
- 71 自包含 e2e 的占位登录态被 App 启动 me() 的 401 打穿（58 例全跳 /login）→ authBoot 内 mock /api/auth/me，再 goto
- 69 视觉护栏跨跑 37-44px「弧边/线交」噪声=Chromium 局部光栅（单通道差 1、逐字节恒不等，肉眼不可见）→ launchOptions 加 --disable-partial-raster（--num-raster-threads=1 无效）
- 67 Tailwind v4 扫描器把注释里的「类名形态字面量」也编译成真工具类（产物凭空多规则、模板里搜不到）→ 注释里并列类名用「与」分隔；等价重构验收要 A/B 产物字节比对
- 61 prisma migrate diff 把 schema 外手工建的索引当漂移要 DROP（trgm GIN 来自 raw SQL 迁移，deploy 即废全文检索）→ 迁移先 --create-only 人工审查 SQL 再 deploy
- 58 vite 长跑实例删除源文件后解析缓存咬旧路径 → 404 白屏（白屏无 JS 报错先查网络层，重启 client dev 即愈）
- 52 视觉模型核验有附和性假阳性（Vite 增量漏更致半旧半新）→ 可量化断言一律 evaluate 实测，视觉模型只判观感
- ㊽ pwsh 改文件两种静默毁伤（引号边界 no-op；嵌套数组拍平成单字符替换）→ 改文件一律用编辑工具；批量脚本走临时 .ps1，替换对按「old=>new」字符串解析
- ㊺ prisma generate 后 watch 增量漏编 generated → dist 新旧混杂写接口 SYSTEM_ERROR → 全量 nest build + 真内容变更触发重启
- ㊷ pwsh 中文乱码仅显示层（存储无损）→ od 字节级验证再动手
- ㉒ 自动化注入点不动交互组件（locator click/fill/press 超时或空转、不驱动 v-model）→ 走 evaluate 合成事件链 / setupState 直调
- ⑫ pnpm 供应链校验卡死 → 切 npmmirror
- ⑨ node 删除保护拦 dev server → 清 NODE_OPTIONS
- ⑥ Windows 保留端口 EACCES（低段 3000 也中）→ server 已迁 3300；proxy 逃逸口 VITE_API_TARGET
- ⑤ git CRLF 警告无害
- ④ pnpm 安装脚本被拦 → allowBuilds
- ② prisma generate 后编辑器类型仍旧
- ① Vite watch 损坏「改了没生效」（重构后 is not defined 同族 = ⑱）→ 先重启再排查；轻症 mtime touch 免重启

**前端（Vue / naive / ProTable）**
- 70 ProTable 首启列宽基线按内容量宽 → 逐轮变化的列内容（服务端时间戳字形宽差）带动其后弹性列位移 3px、遮罩框宽度也随之变 → 该类页不立像素基线（根治：固定宽优先 / 复用登录态）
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
- 53 CSS 注释内「星号紧跟斜杠」序列提前闭合注释、静默吞掉后续规则 → 注释内并列用「与」分隔；check-design-tokens 已守卫
- 51 patchStyle 无条件重写 style（同值也写）→ 直写状态并入绑定真源，或改 Vue 渲染的合成元素彻底消除直写
- ㊿ 绕过状态层的 DOM 直写元素不能带响应式 :style（重渲染 patch 拉回绑定值）→ 高频附属指示器拆独立渲染单元
- ㊾ TanStack v9 受控切片同 tick 竞态（burst 读旧 store）→ 受控桥按意图差量合并，勿直写引擎快照
- ㊹ 自动化点不动 naive hover 下拉（teleport 菜单）→ 组件 setupState 直调兜底
- ㊵ 候选层 body+fixed：锚格正下方展开、不盖锚格 + 视口滚动即关闭 + 点击非空格即重开（层内滚动排除、teleport 断链 token 自声明）
- ㊳ 候选层吸顶表头三连（padding 天窗漏行、collapse 丢边框、scrollIntoView 不避让）→ 滚动容器零纵向 padding + separate 边框 + scroll-padding 避让
- ㊱ NTFS 大小写漂移 TS1261 / git add 大小写不符静默漏文件 → add 照抄 status 路径、commit 前核 status 清空
- ㉟ 表格类页面页根三段式骨架（否则整页「崩了」）；高度链每层 flex 子项都要 min-h-0（ListShell 内容区漏过）
- ㉞ naive 组件 scoped 样式不生效 → 走 attrs/props
- ㉝ 跳格后无焦点（函数 ref 卸载时序）
- ㉜ SortableJS 合成事件 GUI 测试没反应
- ㉚ 拖宽列不出滚动条（min-width 沿 flex 链传染 + 滚动容器正反馈）→ 滚动容器 contain: inline-size
- ㉘ NSelect #action 插槽焦点塌陷
- ㉗ naive 数值/数组必填校验要显式 type
- ㉖ NScrollbar 外置 rail 滚动失效
- ⑳ naive 日期 token 是小写 yyyy
- ⑭ 异步候选回车选首条要兜底
- ⑦ Vite 预构建缓存陈旧 → 新端点 undefined

**后端与工程**
- 76 同一事务的两个时刻列取时点不同源（一个 DB `now()`、一个 JS `new Date()`）→ `completed_at` 早于 `created_at` 1~19ms；同一时刻多列要么都交 DB `transaction_timestamp()`、要么都传同一个 Date
- 74 乐观锁令牌用秒级 updated_at 渲染串 → 同秒两次编辑都"成功"、后写覆盖前写；令牌用 `version` 整型列 + CAS（`where:{id,version}` + `version:{increment:1}`），时间戳只做展示
- 75 日期入参只校验字形不校验日历 → `'2026-02-31'` 在 JS 里宽松进位成 3/3（静默改日）、在 raw SQL 里 500；`dateString` 已带日历 refine、`parseDate`/`beijingDayStart` 已带守卫，新端点直接用 dateString
- 73 Prisma Date 参数是不带偏移的 UTC 墙钟文本，timestamptz 列按会话时区解释（非 UTC 即错 8h）→ 会话时区三层钉死（compose command / 连接参数 options / 启动断言非 UTC 拒启）；raw SQL 用 ISO 带 Z 串 + ::timestamptz、禁 ::timestamp；ALTER timestamp→timestamptz 必带 USING AT TIME ZONE 'UTC'
- 64 可负字段误配非负 canonical 校验（金额/数量同理）→ 一条负值记录让整个列表 zod parse 失败静默空表（只炸读端）→ 金额用 signedMoneySchema/DtoSchema、数量用 quantitySchema/DtoSchema
- ㊻ 订单级金额与明细 join 聚合扇出重复计数 → 两类聚合各用标量子查询分开
- ㊸ PG VALUES 列别名禁类型标注 → cast 只能写每行元组内（preview/execute 分路径要各自真发一次）
- ㊶ 多文件 prisma schema 的 output 以 schema/ 目录为基准（比单文件深一层）
- ⑬ SQL 乘法 scale 相加 → ROUND 收口
- ⑪ 时间窗口参数形态配列类型：@db.Date 列传日期串/parseDate（UTC 零点），时刻列 ORM 传 beijingDayStart 瞬间、raw SQL 传 ISO 带 Z 串 + ::timestamptz（禁 ::timestamp）——错配即"今日"变"昨日"或错 8 小时
- ⑩ 共用 DTO 增字段 → 核对全部引用端点
- ⑧ zod refine 禁 omit/extend
- ③ 契约包循环导入 → server 启动崩

## 文档地图

| 要做什么 | 读哪里 |
|---|---|
| 产品功能范围 / 页面交互细节 | docs/REQUIREMENTS.md 第 3、4 节 |
| 表结构 / 字段设计 | docs/REQUIREMENTS.md 第 5 节 |
| 业务规则与公式（库存/采购/销售/并发/一致性） | docs/REQUIREMENTS.md 第 6 节（A~E 五组） |
| 里程碑与验收标准 | docs/REQUIREMENTS.md 第 7 节 |
| 里程碑 GUI 验收清单（自检用） | docs/acceptance/M7.md |
| 技术栈 / 工程结构 / monorepo 规则 / 模块与页面代码组织 | docs/conventions/structure.md |
| API 协议 / 契约模式 / 错误码 / 常量与枚举 | docs/conventions/api.md |
| 前端通用约定（请求封装 / vue-query / 表单 / 页签 / toast / MoneyInput） | docs/conventions/frontend.md |
| Tailwind CSS v4 与设计 token（唯一登记表 tokens/registry.ts / 两个生成物 / naive 主题 / 刻度表 / 禁写清单） | docs/conventions/tailwind.md |
| ProTable 统一表格（双形态 / TanStack v9 状态桥 / 列工程 / 生产接入；唯一表格物种，只读文书/mini 表走 display 最小配置） | client/src/components/ui/pro-table/README.md（canonical） |
| 后端约定（Guard / 事务 / 库存入口 / 日志 / 配置 / 索引） | docs/conventions/backend.md |
| 测试约定与 e2e 护栏 | docs/conventions/testing.md |
| 前端重构结论 / 抽象层复用入口 / 遗留项（已结项，再动前端结构时先读） | docs/refactor-backlog.md |
| 部署（compose / 备份 / 打印 / 针打坑） | docs/conventions/deployment.md |
| 金额域设计（口径 / wire 格式 / 分摊 / 对账） | docs/conventions/money.md（实现层 @butler/money-core） |
| 踩坑全文（症状 / 根因 / 处置 / 教训） | docs/pitfalls.md |
| Naive UI 组件 API/示例存疑 | 官方文档 naiveui.com（中文）；写不熟的组件先查再写，注意 prop 名差异（allowClear→clearable、showSearch→filterable 等） |

## 用户直接约束（每次会话必守）

- **注释风格（2026-09-06 起）**：单行注释一律用 `//`，不用 `/** */`；不给导出加 `@deprecated` 标注（VSCode 会显示"已弃用"提示）——废弃/过渡语义靠文档与命名说明表达。
- **admin 账号密码归用户管理，AI 禁止修改**（2026-09-01 起当前密码为 `123456`，用户自设）。GUI 自检需要登录时直接用已知密码；若任何场景必须改密，测完立即改回原密码并明确告知用户。seed 里的初始密码 `admin123456` 仅在全新建库 seed 时生效，seed 后不要重设。
- **GUI 自检里的破坏性操作只碰自己刚建的临时数据**（2026-09-10 起，起因：验证批量删除时凭列表外观假设"墙壁开关"有库存会被跳过，实际它无流水无库存被真删）：删除/作废/批量状态类验证，目标一律是本次会话创建的临时记录；需要"被拦截/跳过"分支时先用接口核实目标数据的流水/库存状态，或改用接口级验证，禁止对既有业务数据做假设。
