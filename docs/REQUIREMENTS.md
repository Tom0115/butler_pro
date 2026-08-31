# butler-pro 进销存管理系统 · 需求文档

> 版本：v1.0（待确认）
> 适用规模：单体店铺，员工 5 人以内
> 技术栈：React 19 + Ant Design 6 + Vite / NestJS 11 + Prisma 7 / PostgreSQL 17 + JWT（版本策略见 9.1）

---

## 1. 项目概述

为单体店铺提供覆盖「采购 → 入库 → 销售 → 出库 → 库存 → 收付款 → 报表」完整闭环的 Web 后台管理系统。

**设计原则（按 5 人小店取舍）：**

- 流程宜简不宜繁：销售默认"开单即出库"一步完成；采购保留"下单 → 入库"两步（因为存在在途货）。
- 权限做简化 RBAC：按**页面/菜单级**控制，不做按钮级细粒度（数据表预留扩展）。
- 库存以流水为准：每一笔库存变动都有流水记录，可追溯；报表数字由流水推导。
- 成本核算采用**移动加权平均法**（每次入库重算平均成本，销售成本按出库时点均价计）。

## 2. 用户与权限

### 2.1 预置角色

| 角色 | 权限范围 |
|---|---|
| 管理员（老板） | 全部功能：含成本/毛利/利润报表、库存调整、用户管理、删除类操作 |
| 店员 | 基础资料查看、开销售单、开采购单、查库存、编辑未作废单据；**不可见/不可做**：成本价、毛利、利润报表、用户管理、作废/删除单据、库存调整 |

### 2.2 账号功能

- 管理员创建账号、启用/停用、重置密码
- 登录：账号 + 密码（bcrypt 存储），JWT 鉴权，token 有效期 7 天
- 个人中心：改自己密码

## 3. 功能模块清单

### 3.1 基础资料

**商品管理**
- 字段：商品编码（**纯数字流水自动生成，从 1001 起，可手改自定义**）、名称、**别名（可多个，店内的叫法）**、分类（两级）、品牌、规格、单位、成本价（仅管理员可见）、销售价、**最低售价**（可空=不限制，开单改价低于它则拦截）、库存下限、库存上限、状态（启用/停用）、备注；另有系统自动维护的只读信息：**最近进价 / 最近入库日期 / 默认供应商**（见 5.4）
- **商品复制**：列表行"复制"按钮，带出全部基础字段（编码自动重新生成、清空自动维护字段），改名改规格保存即建档
- **搜索（单框多关键词）**：空格分隔随意组合，如 `zt nxb 63`——每个关键词命中 名称/编码/规格/品牌/别名 或其拼音首字母任意一项即可，全部关键词都命中才返回（机制见 5.4 search_text）；分类筛选独立；支持停用过滤
- **建档防重（两级提示）**：保存时先规范化（去空格/全角转半角/统一小写）再与已有启用商品比对——① 名称+规格+品牌全相同 → **强提示**"高度疑似重复"；② 仅名称相同 → **弱提示**"疑似同名"（同名不同规格属合法情况，仅提醒）；列出疑似商品供确认，确认是新商品才放行并记日志；不用编辑距离等模糊匹配（误报骚扰大于漏报价值，v1 不做）（判定原则见业务规则 F5）
- **Excel 批量导入（M2 附带）**：模板列 = 编码(可空则自动生成)/名称/别名/分类/品牌/规格/单位/成本价(作为期初均价)/销售价/期初库存/下限/上限；导入自动生成 search_text，期初库存生成"期初"流水；导入完成逐行反馈成功/失败原因

**商品分类**：**两级封顶**（大类 → 小类，如 食品 → 饮料），对应货架逻辑；同一父级下名称唯一（前缀隔离）；支持同级排序；有商品引用不可删、有子分类的大类须先清子类；两级封顶由后端校验；表结构见 5.6；商品表单用级联选择器两步选完

**品牌管理**：品牌名称；录商品时品牌栏为**联想输入**——输入提示已录品牌可直接选，未录的可顺手新建，避免同一品牌多种写法

**单位管理**：单位名称（初始化预置 瓶/箱/个/袋/盒/kg/L 等常用单位，可增改）；录商品时下拉选择

**供应商管理**：名称、联系人、电话、地址、备注、期初应付账款

**客户管理**：名称（**唯一**，保存时重名直接拦截，与供应商口径一致）、电话、备注、期初应收账款。支持"散客"（不选客户直接开单）

### 3.2 采购管理（简化流程：开单 → 货到入库）

**业务流**：开采购单发给供应商（此时**不加库存**，货为"在途"）→ 货到后点【货到了】→ 确认实收 → 加库存 + 重算成本 + 生成应付

**采购单**
- 字段：单号（`CG`+年月日+序号）、供应商、明细（商品、数量、采购单价）、采购金额（明细自动汇总）、运费合计、已付/未付金额（自动算）、付款状态（未付/部分付款/已付清）、单据日期、**预计到货日期**（可填，超期提醒用）、**物流单号**（可填）、备注、状态
- **开单时即可登记付款**（先款后货场景，如 1688 现款下单）：单据底部付款区默认"未付"，填入已付金额 + 支付方式即记一笔付款流水；货未到时表现为供应商负余额（预付），不影响库存
- 状态流转：`在途 → 部分入库 → 已入库（全部收齐自动完成）`；部分入库后剩余不想要的可点**结束收货**提前完成；未到货前可整单**取消**（若已预付，取消时提示需要处理退款/转下次，日志留痕）
- **无审核环节**：开单即生效进入在途；店员开的大额采购单老板通过在途列表可见即可
- 明细选商品时自动带出该商品的**最近进价**（从未进过则用商品成本价）作默认采购单价，可改
- **默认供应商联动**：新建采购单先选商品时，若尚未选供应商则自动填入该商品的默认供应商；手动选过则不覆盖
- 采购单**不打印**：支持导出 PDF/长图（含供应商信息与明细合计），微信直接发给供应商

**编辑规则（全系统统一：随时可改，系统自动修正后果）**
- 所有未作废的采购单，任何有采购权限的人都可随时编辑——商品、数量、单价、运费、付款均可改，保存即生效
- 已入库单保存时系统自动"冲正重入"：按原入库明细撤销库存与成本，按新明细重新入库并重算均价、重算应付；流水记录"单据修改调整"，修改前后明细写入操作日志
- **付款信息**：任何时候可补记、可修改，不受单据状态限制
- **作废仅限管理员**（防损：编辑有痕可查，作废会使单据整体消失）

**入库确认（货到了按钮）**
- 点【货到了】进入入库确认页：带出原单明细，默认实收数量 = 订购数量；**实收数量可改**（处理少发、破损拒收），**采购单价可改**（到货后议价）
- 支持分批到货：先到 60 件先确认 60 件，单据转"部分入库"，剩余继续等货
- 允许小幅超收（如赠品），按实收数量入库并提示
- 确认动作：库存增加 + **重算移动加权平均成本** + 按实收×实价生成应付 + **更新商品最近进价/最近入库日期/默认供应商**
- **结算区（确认时自动核对钱）**：确认后单据应付 = 实收金额 + 运费，系统对照已登记付款自动算出付款状态（未付/部分付款/已付清）；如需补付尾款（如下单付了定金，货到付尾款）当场补记一笔即可，付清则该单直接"已付清"
- 免单入库（急用货）：可直接"采购入库"不开采购单，同样加库存、生成应付（管理员权限）

**在途提醒**
- 在途采购单列表按下单日期排序，填了预计到货日期的按预计日期超期标黄，未填的默认 7 天未到标黄，防止遗忘或重复下单

**采购退货（两条路径）**
- **验收时发现（最常见，不用退货单）**：货到确认入库时，把破损/错发的量直接从实收数量中扣掉——未入库即无需退货，钱按实收算
- **入库后发现**（质量问题、与供应商协商退回）：开采购退货单，流程 3 步——① 选供应商（可关联原采购单自动带出商品和单价，也可直接选商品手填）→ ② 填退货数量、退货单价（默认原采购价，可改）→ ③ 确认
- 确认动作：库存减少（成本按移动加权均价扣）+ 应付按退货单价 × 数量冲减
- 已付清的货退货：供应商余额自动变负（= 他欠你），下次进货自动抵扣，或补记一笔收款退现款
- 无审核环节；退货单可打印随货给供应商；编辑规则与采购单一致

### 3.3 销售管理

**销售开单（本系统最高频页面）**
- 两种开单方式：
  - **即时开单**：点结算立即出库扣库存（进店即买的散客）
  - **预开单（待出库）**：先录单存为"待出库"——**不扣库存、不记账**，适合"今天先写好、明天让员工送货"的场景；员工在待出库列表点【执行出库】后生效（此时校验库存、扣库存、记账）
- 状态只有三个：`待出库(草稿) → 已出库 / 已作废`；退货不体现为单据状态，通过详情页关联退货单查看
- **随时可编辑（与采购单统一规则）**：未作废的销售单所有人可改（商品、数量、单价、支付方式、收款）；已出库单保存时系统自动"冲正重出"修正库存、成本与应收，修改前后明细写入操作日志；待出库单编辑无副作用
- 待出库单任何人可执行、可取消（未生效、无账务风险）；待出库单可打印送货单随货给客户签收
- 改价校验：单价可改（抹零/熟客价），但**不得低于商品最低售价**（未设则不限制），前后端双重校验
- 开单页布局：左侧商品搜索区（**多关键词搜索**，空格分隔随意组合，机制同商品管理，点击加入）+ 右侧购物车明细（商品、数量可改、单价可改、小计）+ 底部合计与结算（客户可选散客、支付方式：现金/微信/支付宝/银行/赊账），结算时可选"立即出库"或"存为待出库"
- 库存不足时：**禁止出库并提示**（v1 固定禁止超卖、无开关，账实一致优先；待出库单执行出库时同样校验）
- **赊账/部分收款**：结算区支付方式选"赊账"或填部分收款金额——货立即出库，差额自动挂到该客户应收名下；**赊账必须先选客户**（散客不可赊账，否则无从对账）；即时收清则不挂应收
- **针式打印送货单**：销售单出库后可打印——**二联二等分压感纸（241mm 宽 × 140mm 高，一次出两联：客户联 + 留存联）**；内容：单号、日期、客户、明细（品名/规格/单位/数量/单价/金额）、合计与大写金额、经手人签字位；实现为浏览器打印自定义纸张（见第 9 节），支持打印偏移校准
- 作废（已出库单，仅管理员）：整单回滚库存与账款，不限当日（作废当日冲减），原因留痕

**销售退换货（一张单据覆盖退货与换货）**
- 入口：销售单列表/详情点"退换货"，或独立"销售退换货"页面新建
- 单据结构：退回明细（商品、数量、退回单价默认原售价可改）+ 换出明细（可选，商品、数量、售价默认现售价可改）；差价 = 换出金额 − 退回金额自动计算，多退少补（>0 补收选支付方式，<0 退现款，=0 直接确认）；换出区留空即纯退货
- 确认动作（单事务）：退回商品库存回增 + 换出商品库存扣减（不足拦截）+ 应收冲减/差价结算 + 成本按移动加权均价处理
- 退款方式：退现款（现金/微信/支付宝/银行）或冲减应收（原赊账单退货即少欠）
- 关联原销售单可选（带出商品与价格）；无单退换货仅管理员；原销售单不改状态，详情页显示"已退 X 件"（由退货记录汇总）
- 换货报表口径：退货计入退货、换出计入销售，销售额净变动 = 差价，不虚增
- 退回即报废的货：退货单一律回库存，报废事后走库存调整（管理员报损）
- 可打印退换货凭证；随时可编辑、作废仅管理员（统一规则）

### 3.4 库存管理

> 设计哲学：**库存是单据的副产品，不是人工管理出来的**——开单自动变库存，日常零操作；唯一主动操作是盘点和报损。

**数据模型（极简）**：实时库存表（一个商品一行一个数量）+ 出入库流水表（每笔变动一行，只增不改）。无仓库/库位/批次维度。铁律：库存数 = 全部流水之和，改单/作废自动冲正，任何时刻自洽。

**库存变化来源（8 种，全部自动）**：采购入库 ＋ / 采购退货 － / 销售出库 －（即时单与待出库执行） / 销售退换货（退回＋换出－） / 盘点盈亏 ± / 报损报溢 ± / 改单冲正自动重算

**实时库存**：按商品分类筛选，列：商品、库存数量、库存下限、预警状态
**出入库流水**：全部库存变动明细（时间、商品、±变动数量、变动后结存、来源单据可跳转、操作人）；**只增不改**；按商品/时间段/类型筛选
**库存盘点（唯一花时间的操作，建议月底）**：新建盘点单 → 选范围（全部/某分类/局部几个商品）→ 系统带出账面数 → 打印盘点表 → 录入实盘数（自动算差异）→ 管理员确认 → 库存调至实盘数、流水记"盘点"；生成时快照账面数，确认时若期间库存有变动则提示按最新账面重算
**库存调整（报损报溢）**：管理员手工调整，数量 ± + 原因（破损/过期/赠品/失窃）+ 备注，流水留痕
**库存预警**：低于下限标红（该进货）、高于上限标黄（积压）；首页卡片 + 独立清单页
**负库存保护**：任何出库前校验库存，事务 + 行锁防并发，不足即拦

**v1 不做（保持简单）**：批次/效期管理、库位管理、自动补货建议、库存预留

### 3.5 资金管理（余额制 + 可选核销）

**设计原则：付款/收款是独立动作，任意时点可登记（下单预付、货到付款、事后补记）；入库/出库时产生应付应收。开单不动库存。**

**往来余额（应付/应收）**
- 每个供应商/客户一个往来余额：应付为正 = 我欠他，**负数 = 我已预付/多付**（不需要"预付账款"概念）
- `应付余额 = 供应商期初应付 + 累计入库金额(含运费) − 累计付款 − 采购退货冲减`；`应收余额 = 客户期初应收 + 累计销售金额 − 累计收款 − 销售退换冲减`；余额全部实时推导，不落表
- 供应商/客户详情页：往来流水逐笔列示（入库/销售/收付款/退货）+ 当前余额，随时可对账

**收付款单（极简 + 全自动 FIFO 核销）**
- 收付款单字段极简：选客户/供应商 + 金额 + 支付方式（现金/微信/支付宝/银行）+ 备注，**不需要指定还的是哪几张单**（客户付钱从来不是按单还的）
- **FIFO 自动核销**：收款/付款入账时，系统自动按单据时间从旧到新依次核销到具体单据——单据付款状态（未付/部分/已付清）、客户/供应商余额、预付抵扣全部自动保持准确，用户零操作
- 多付自动转预付（负余额），下次赊账/进货自动抵扣
- 采购单开单页内可直接顺手登记付款（同样走 FIFO 核销）
- 应付/应收列表页：按余额排序，下钻看明细；采购/销售单列表可按付款状态筛选（未付/部分付款/已付清）

**资金流水**：全部收付款记录，按支付方式/时间段汇总统计
**对账单**：客户/供应商可查看指定时间段的往来对账单（逐笔明细 + 期末余额），催账、月结对账用；打印功能 v1 不做（v2 再加）

**v1 明确不做（表结构预留）**：多账户余额对账（现金账本/微信账本核对）、账期到期提醒、手动核销（采用全自动 FIFO 核销）、客户信用额度自动管控

### 3.6 报表统计

| 报表 | 维度 | 关键列 |
|---|---|---|
| 进销存汇总 | 时间段 × 商品 | 期初数量/金额、采购入库、销售出库、退货、盘盈亏、期末数量/金额 |
| 销售报表 | 日/商品/客户/支付方式 | 单数、销售额、销售成本、毛利（成本毛利仅管理员） |
| 采购报表 | 时间段 × 供应商 | 单数、采购金额、入库情况 |
| 往来对账 | 客户/供应商 | 期初、本期增加、本期收付、期末余额 |

### 3.7 首页仪表盘

- 今日/本月：销售额、毛利、销售单数、采购额
- 待办提醒卡片：今日待出库销售单数、库存预警数、在途超期采购单数、应收应付总额
- 近 30 天销售趋势折线图、今日最新销售单列表

### 3.8 系统管理

- 用户管理（管理员）
- 操作日志：登录日志 + 关键操作（审核、作废、删除、库存调整、改价）留痕，可查不可改
- 列表通用导出 Excel（前端导出即可）

## 4. 页面清单（约 25 个页面）

| # | 菜单路径 | 页面 | 类型 |
|---|---|---|---|
| 0 | — | 登录页 | 全屏 |
| 0 | — | 主布局（左侧折叠菜单 + 顶栏面包屑/用户） | 布局 |
| 1 | 首页 | 仪表盘 | 看板 |
| 2 | 基础资料 | 商品管理 | 列表+抽屉表单 |
| 3 | 基础资料 | 商品分类 | 树形列表 |
| 4 | 基础资料 | 品牌管理 | 列表+弹窗 |
| 5 | 基础资料 | 单位管理 | 列表+弹窗（预置常用单位） |
| 6 | 基础资料 | 供应商管理 | 列表+弹窗 |
| 7 | 基础资料 | 客户管理 | 列表+弹窗 |
| 8 | 采购 | 采购单列表（在途/部分/已入库页签，含【货到了】按钮） | 列表+状态标签 |
| 9 | 采购 | 采购单新建/编辑（可打印） | 单据编辑页（主从表） |
| 10 | 采购 | 货到入库确认页 | 确认页（实收可改） |
| 11 | 采购 | 采购退货 | 列表+单据页 |
| 12 | 销售 | 销售开单 | 高频单据页（见 3.3） |
| 13 | 销售 | 销售单列表 | 列表+详情抽屉 |
| 14 | 销售 | 销售退换货（列表+单据页：退回明细+换出明细） | 列表+单据页 |
| 15 | 库存 | 实时库存 | 列表 |
| 16 | 库存 | 出入库流水 | 列表（只读） |
| 17 | 库存 | 库存盘点 | 盘点单列表+盘点录入页 |
| 18 | 库存 | 库存预警 | 列表 |
| 19 | 资金 | 应收账款 | 列表+下钻 |
| 20 | 资金 | 应付账款 | 列表+下钻 |
| 21 | 资金 | 收付款记录 | 列表+弹窗 |
| 22 | 报表 | 进销存汇总 | 查询报表 |
| 23 | 报表 | 销售报表 | 查询报表+图表 |
| 24 | 报表 | 采购报表 | 查询报表 |
| 25 | 系统 | 用户管理 | 列表+弹窗 |
| 26 | 系统 | 操作日志 | 列表（只读） |

通用交互规范：列表页统一 = 顶部搜索区 + 操作按钮 + 表格 + 分页；单据详情用抽屉；**删除/作废/保存对已生效单据的修改**均需二次确认；所有表单前端校验 + 后端校验；搜索输入 300ms 防抖；**打印：仅销售单对接针式打印机**（二联二等分 241×140mm 压感纸，浏览器打印自定义纸张实现，支持偏移校准）；采购单导出 PDF/长图微信发送；其余单据（送货单 A4 版/退换货凭证/对账单）打印 v1 不做；金额统一展示两位小数。

## 5. 数据库设计（22 张表）

> **全局简化：无仓库维度**——单店单库存池，每个商品一条库存记录。其他表在开发前按 5.1 同样格式逐组展开确认。

### 5.1 采购相关表（已确认）

**purchase_orders · 采购单主表**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| order_no | varchar(32) 唯一 | 单号 `CG20260830-0001` |
| supplier_id | bigint FK | 供应商 |
| status | varchar(20) | in_transit 在途 / partial 部分入库 / completed 已入库 / cancelled 已取消 |
| total_amount | decimal(12,2) | 订购总金额（明细自动汇总，改单自动更新） |
| freight | decimal(12,2) | 运费合计（各批运费汇总） |
| paid_amount | decimal(12,2) | 已付金额（开单预付 + 后续付款累计） |
| payment_status | varchar(20) | unpaid / partial / paid（冗余，便于列表筛选） |
| order_date | date | 单据日期（默认今天） |
| expected_arrival_date | date 可空 | 预计到货日期（超期提醒） |
| logistics_no | varchar(64) 可空 | 物流单号 |
| cancel_reason | varchar(200) 可空 | 取消原因 |
| cancelled_by / cancelled_at | bigint / timestamp | 取消人 / 取消时间 |
| remark | varchar(500) 可空 | 备注 |
| creator_id | bigint FK | 开单人 |
| created_at / updated_at | timestamp | 时间戳 |

**purchase_order_items · 采购单明细**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| purchase_order_id | bigint FK | 所属采购单 |
| product_id | bigint FK | 商品 |
| ordered_qty | decimal(12,2) | 订购数量 |
| unit_price | decimal(12,2) | 订购单价 |
| amount | decimal(12,2) | 行金额 = ordered_qty × unit_price |
| received_qty | decimal(12,2) | 已入库数量累计（分批到货跟踪） |
| remark | varchar(200) 可空 | 行备注 |

**purchase_receipts · 入库批次**（每次"货到了"确认生成一条；免单直入也在此）

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| receipt_no | varchar(32) 唯一 | 入库单号 `RK20260902-001` |
| purchase_order_id | bigint FK 可空 | 关联采购单（免单直入为空） |
| supplier_id | bigint FK | 供应商 |
| total_amount | decimal(12,2) | 本批实收金额 |
| freight | decimal(12,2) | 本批运费（按比例摊入本批商品成本） |
| status | varchar(20) | normal 正常 / reversed 已冲正（改已入库单时原批次标冲正，新批次重新生成） |
| operator_id | bigint FK | 入库操作人 |
| remark | varchar(500) 可空 | 备注 |
| created_at | timestamp | 入库时间 |

**purchase_receipt_items · 入库批次明细**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| receipt_id | bigint FK | 所属入库批次 |
| product_id | bigint FK | 商品 |
| qty | decimal(12,2) | 实收数量 |
| unit_price | decimal(12,2) | 实收单价（到货议价后） |
| amount | decimal(12,2) | 实收金额 = qty × unit_price |

### 5.2 销售相关表（已确认）

**sales_orders · 销售单主表**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| order_no | varchar(32) 唯一 | 单号 `XS20260830-0001` |
| customer_id | bigint FK 可空 | 客户（**空 = 散客**） |
| status | varchar(20) | pending 待出库（草稿） / completed 已出库 / cancelled 已作废 |
| total_amount | decimal(12,2) | 销售总金额（明细自动汇总） |
| paid_amount | decimal(12,2) | 已收金额（即时收清 = total；部分收款介于两者；赊账 = 0） |
| payment_method | varchar(20) | cash / wechat / alipay / bank / credit（赊账） |
| payment_status | varchar(20) | unpaid / partial / paid（冗余，便于列表筛选"未收清"） |
| sale_date | date | 业务日期 |
| completed_at | timestamp 可空 | 出库生效时间（即时开单 = 提交时间；待出库单 = 执行出库时间） |
| cancel_reason | varchar(200) 可空 | 作废原因 |
| cancelled_by / cancelled_at | bigint / timestamp 可空 | 作废人 / 作废时间 |
| remark | varchar(500) 可空 | 备注（如"明天下午给张三送货"） |
| creator_id | bigint FK | 开单人 |
| created_at / updated_at | timestamp | 时间戳 |

**sales_order_items · 销售单明细**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| sales_order_id | bigint FK | 所属销售单 |
| product_id | bigint FK | 商品 |
| qty | decimal(12,2) | 销售数量 |
| unit_price | decimal(12,2) | 成交单价（默认商品售价，可改——抹零、熟客价） |
| cost_price | decimal(12,4) | **出库时点成本单价快照**（= 当时 avg_cost，锁住历史毛利；待出库单在执行出库时填入） |
| amount | decimal(12,2) | 行金额 = qty × unit_price |
| remark | varchar(200) 可空 | 行备注 |

**sale_return_orders · 销售退换货单主表**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| return_no | varchar(32) 唯一 | 单号 `TH20260902-001` |
| type | varchar(20) | return 纯退货 / exchange 换货 |
| sales_order_id | bigint FK 可空 | 关联原销售单（无单退换货为空，仅管理员） |
| customer_id | bigint FK 可空 | 客户（从原单带出或手选，散客退货可为空） |
| return_amount | decimal(12,2) | 退回部分金额合计 |
| exchange_amount | decimal(12,2) | 换出部分金额合计 |
| diff_amount | decimal(12,2) | 差价 = exchange − return（>0 客户补，<0 店退，=0 无） |
| refund_method | varchar(20) | **一字段两用**：差价>0 时 = 补收支付方式；<0 时 = 退款方式；credit = 冲减应收不动钱 |
| status | varchar(20) | completed 已确认 / cancelled 已作废（开单即生效，无草稿） |
| cancel_reason / cancelled_by / cancelled_at | 可空 | 作废信息（作废 = 库存与账反向回滚） |
| remark / operator_id / created_at / updated_at | | 备注、经办人、时间戳 |

**sale_return_items · 销售退换货单明细**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| return_order_id | bigint FK | 所属退换货单 |
| direction | varchar(10) | `in` 退回 / `out` 换出（一张明细表区分两个方向） |
| product_id | bigint FK | 商品 |
| qty | decimal(12,2) | 数量 |
| unit_price | decimal(12,2) | 单价（退回 = 原售价默认可改；换出 = 现售价默认可改） |
| cost_price | decimal(12,4) | 成本快照（退回按当时均价扣回，换出按当时均价计成本） |
| amount | decimal(12,2) | 行金额 = qty × unit_price |

### 5.3 库存相关表（已确认）

**inventories · 实时库存**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| product_id | bigint FK 唯一 | 一个商品一行（无仓库维度） |
| qty | decimal(12,2) | 当前库存数量（恒等于流水累计，可审计） |
| updated_at | timestamp | 最后变动时间 |

**inventory_records · 出入库流水（只增不改）**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| product_id | bigint FK | 商品 |
| change_qty | decimal(12,2) | 变动数量（＋入 / －出） |
| after_qty | decimal(12,2) | 变动后结存 |
| biz_type | varchar(20) | purchase_in 采购入库 / purchase_return 采购退货 / sale_out 销售出库 / sale_return 销售退回 / exchange 换货 / stocktake 盘点 / adjust 调整 / reverse 冲正 |
| biz_id | bigint | 来源单据 id（流水页可点击跳转原单） |
| operator_id | bigint FK | 操作人 |
| remark | varchar(200) 可空 | 说明（如"月末盘点盘亏 2"） |
| created_at | timestamp | 变动时间 |

**stocktakings · 盘点单主表**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| stocktake_no | varchar(32) 唯一 | 单号 `PD20260831-001` |
| status | varchar(20) | draft 录入中 / confirmed 已确认 / cancelled 已作废 |
| diff_amount | decimal(12,2) | 盈亏金额合计（按当时均价计算，确认时写入） |
| confirmed_by / confirmed_at | bigint / timestamp 可空 | 确认人 / 确认时间 |
| remark / operator_id / created_at / updated_at | | 备注、创建人、时间戳 |

**stocktaking_items · 盘点明细**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| stocktaking_id | bigint FK | 所属盘点单 |
| product_id | bigint FK | 商品 |
| book_qty | decimal(12,2) | 生成时账面数（快照） |
| actual_qty | decimal(12,2) 可空 | 实盘数（未盘为空） |
| diff_qty | decimal(12,2) 可空 | 差异 = actual − book（确认时按最新账面校验重算） |

### 5.4 商品表（已确认）

**products · 商品表**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| code | varchar(32) 唯一 | 商品编码，纯数字流水自动生成——起始 1001（4 位够数千商品，超 9999 自动进 5 位无缝），表单打开预填下一可用号，保存时撞号自动顺延；可手改自定义，唯一校验拦重 |
| name | varchar(100) | 商品名称 |
| aliases | varchar(500) 可空 | 别名，逗号分隔（如"老坛酸菜,酸菜面"），别名内不允许逗号；表单为标签式输入 |
| search_text | text | **搜索聚合字段（系统自动维护，统一小写）**：name + code + spec + 品牌名 + 各别名，及各自拼音首字母，空格分隔 |
| category_id | bigint FK | 分类（两级树） |
| brand_id | bigint FK 可空 | 品牌（brands 表，录商品时联想输入） |
| spec | varchar(50) 可空 | 规格（如 500ml×24/箱） |
| unit_id | bigint FK | 计量单位（units 表，下拉选择） |
| avg_cost | decimal(12,4) | **移动加权平均成本，系统自动维护**（4 位小数，减少小数量入库的累积误差）；表单"成本价"仅为其初始值 |
| min_sale_price | decimal(12,2) 可空 | 最低售价（开单改价低于它则拦截；空 = 不限制） |
| default_supplier_id | bigint FK 可空 | 默认供应商（最近一次采购的供应商，入库时自动维护） |
| last_cost_price | decimal(12,2) 可空 | 最近进价（最近一次入库实收单价，自动维护；开采购单自动带出） |
| last_purchase_date | date 可空 | 最近入库日期（自动维护） |
| sale_price | decimal(12,2) | 销售价（开单默认售价，单上可改） |
| min_stock | decimal(12,2) 可空 | 库存下限（空 = 不预警） |
| max_stock | decimal(12,2) 可空 | 库存上限（空 = 不预警积压） |
| status | varchar(20) | enabled 启用 / disabled 停用 |
| remark | varchar(500) 可空 | 备注 |
| creator_id | bigint FK | 创建人 |
| created_at / updated_at | timestamp | 时间戳 |

- 期初库存不在本表：新建商品可填期初数量，系统生成"期初"流水，库存仍由流水推导
- **search_text 搜索机制**：保存商品时把 name/code/spec/品牌名/各别名及其拼音首字母（pinyin-pro 生成，非汉字原样保留、小写、去符号）拼成一个字段，统一小写、空格分隔；搜索时输入按空格分词，每个关键词 `search_text LIKE '%词%'`，**多词 AND 全命中才返回**，词序无关；排序 = 名称精确相等 > 名称前缀 > 名称升序；输入/数据任一变化自动重算 search_text；关键词含 % _ 时转义；空结果提示"试试用空格分开关键词"
- 千级商品 LIKE 毫秒级，无需索引；未来数万级再加 pg_trgm GIN 索引
- 品牌栏联想输入、单位栏下拉选择（见 3.1），保证写法统一；被商品引用的品牌/单位不可删除
- v1 不做商品图片

### 5.5 品牌与单位表（已确认）

**brands · 品牌表**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| name | varchar(50) 唯一 | 品牌名称 |
| remark | varchar(200) 可空 | 备注 |
| creator_id | bigint FK | 创建人 |
| created_at / updated_at | timestamp | 时间戳 |

**units · 单位表**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| name | varchar(20) 唯一 | 单位名称 |
| sort_order | int | 显示排序 |
| created_at / updated_at | timestamp | 时间戳 |

- 初始化预置常用单位：瓶、箱、个、袋、盒、包、桶、卷、双、套、kg、g、L、ml
- 品牌与单位**不设 status**：没有"过时但仍需保留"的生命周期——录错的未被引用可直接删除，被引用的不可删但可改名纠错（引用 id，改名后历史单据自动跟随）

### 5.6 分类表（已确认）

**categories · 分类表**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| name | varchar(50) | 分类名称 |
| parent_id | bigint FK 可空 | 父分类（空 = 一级大类），两级封顶 |
| sort_order | int | 同级内显示排序 |
| created_at / updated_at | timestamp | 时间戳 |

- 同一父级下 name 唯一（不同大类下允许同名小类）
- 两级封顶：parent_id 已指向子分类时禁止再建子级（后端校验）
- 删除保护：有商品引用不可删；大类须先清空子分类
- 无 status（不设状态，与品牌/单位同理）；纯组织与报表维度，不参与编码与价格

### 5.7 系统与往来表（已确认）

**users · 用户表**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| username | varchar(50) 唯一 | 登录名 |
| password_hash | varchar(100) | bcrypt 哈希；重置密码仅管理员操作 |
| name | varchar(50) | 姓名（单据"开单人"显示用） |
| role_id | bigint FK | 角色 |
| status | varchar(20) | enabled / disabled（离职停用：不能登录，历史单据保留署名） |
| last_login_at | timestamp 可空 | 最后登录时间 |
| remark | varchar(200) 可空 | 备注 |
| created_at / updated_at | timestamp | 时间戳 |

- v1 无手机号/邮箱（不做找回密码、不做短信通知）；首个账号 admin 由系统初始化创建（见第 9 节）

**roles · 角色表**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| name | varchar(50) 唯一 | 角色名 |
| permissions | jsonb | 权限码数组（见下方矩阵） |
| remark | varchar(200) 可空 | 备注 |
| created_at / updated_at | timestamp | 时间戳 |

- v1 预置「管理员/店员」两角色，**不提供角色管理页面**（表结构支持，v2 需要再加）

**权限码矩阵**：

| 权限码 | 说明 | 管理员 | 店员 |
|---|---|---|---|
| dashboard | 仪表盘 | ✓ | ✓ |
| product.view | 商品/分类/品牌/单位查看 | ✓ | ✓ |
| product.manage | 基础资料新增/编辑 | ✓ | ✗ |
| product.cost | 成本价/均价/最近进价可见 | ✓ | ✗ |
| purchase.view | 采购单查看 | ✓ | ✓ |
| purchase.manage | 开采购单/货到入库/采购退货 | ✓ | ✓ |
| sale.pos | 销售开单/退换货 | ✓ | ✓ |
| sale.void | 作废单据 | ✓ | ✗ |
| inventory.view | 实时库存/出入库流水 | ✓ | ✓ |
| inventory.stocktake | 发起盘点/录实盘数 | ✓ | ✓ |
| inventory.adjust | 报损报溢/盘点确认 | ✓ | ✗ |
| fund.view | 应收应付/往来余额 | ✓ | ✓ |
| fund.pay | 记收付款 | ✓ | ✓ |
| report.view | 进销存/销售/采购报表 | ✓ | ✓ |
| report.profit | 毛利/利润数字可见 | ✓ | ✗ |
| system.user | 用户管理 | ✓ | ✗ |

**suppliers · 供应商表**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| name | varchar(100) 唯一 | 供应商名称（B 端机构，唯一防重） |
| contact | varchar(50) 可空 | 联系人 |
| phone | varchar(20) 可空 | 电话 |
| address | varchar(200) 可空 | 地址 |
| opening_balance | decimal(12,2) 可空 | 期初应付（上线时历史欠款，默认 0） |
| remark | varchar(200) 可空 | 备注 |
| created_at / updated_at | timestamp | 时间戳 |

- 无 status；**当前应付余额不落表**——由入库/付款/退货流水实时推导（余额制），详情页展示往来流水

**customers · 客户表**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| name | varchar(100) 唯一 | 客户名称（保存时重名直接拦截） |
| phone | varchar(20) 可空 | 电话 |
| opening_balance | decimal(12,2) 可空 | 期初应收（默认 0） |
| remark | varchar(200) 可空 | 备注 |
| created_at / updated_at | timestamp | 时间戳 |

- 散客不建档（销售单 customer_id 为空即散客）；无 status；应收余额同供应商，流水实时推导

**payment_records · 收付款流水**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| payment_no | varchar(32) 唯一 | 单号 `SK20260901-001` / `FK20260901-001` |
| type | varchar(20) | receipt 收款 / payment 付款 |
| customer_id | bigint FK 可空 | 收款对象（type = receipt 时必填） |
| supplier_id | bigint FK 可空 | 付款对象（type = payment 时必填） |
| amount | decimal(12,2) | 金额（恒为正数，方向由 type 表达） |
| payment_method | varchar(20) | cash / wechat / alipay / bank |
| biz_date | date | 业务日期 |
| remark | varchar(200) 可空 | 备注（如"还 3 月账"） |
| creator_id | bigint FK | 经手人 |
| created_at / updated_at | timestamp | 时间戳 |

- **不存核销明细、无关联单据字段**：单据付款状态按 FIFO 实时推导（见 3.5）
- 可修改可删除（录错纠正用）；删除仅管理员；任何变更记日志并重算相关单据付款状态

**operation_logs · 操作日志（只增不改不删）**

| 字段 | 类型 | 说明 |
|---|---|---|
| id | bigint PK | 主键 |
| user_id | bigint FK | 操作人 |
| module | varchar(30) | auth / product / purchase / sale / inventory / fund / system |
| action | varchar(50) | 动作码：login / create / update / void / delete / adjust / confirm_stocktake / role_change 等 |
| target_id | bigint 可空 | 操作对象 id |
| target_desc | varchar(200) | 对象描述（如"销售单 XS20260830-0001"） |
| detail | jsonb | 变更前后快照（修改已生效单据时记录前后明细） |
| ip | varchar(50) 可空 | 登录日志记录来源 |
| created_at | timestamp | 操作时间 |

- 只增不改不删（应用层 + 数据库权限双重保证，与库存流水同策略）

## 6. 关键业务规则汇总

### A. 库存与成本（核心公式）

1. **库存恒等式**：任意时刻 `商品库存数 = 该商品全部库存流水 change_qty 之和`；库存与流水任何一方被单独修改即为 bug，提供对账校验能力
2. **库存金额**：`库存金额 = 库存数量 × 当前移动加权均价 avg_cost`
3. **移动加权均价（仅在采购入库时重算）**：`新均价 = (结存数量 × 原均价 + 实收数量 × 实收单价) ÷ (结存数量 + 实收数量)`；结存为 0 时新均价 = 本次实收单价；免单直入与按单入库同一逻辑；**采购退货不重算均价**（只按当前均价扣库存）
4. **销售成本快照**：`cost_price = 出库时点 avg_cost` 写入销售/退换明细；此后均价再变不影响历史单的毛利
5. **毛利**：`毛利 = 销售实收金额 − Σ(明细数量 × 明细 cost_price)`；含成本的数字仅对具备 `report.profit` 权限的角色输出
6. **运费摊销**：入库批次运费按金额比例摊入本批各商品：`分摊运费 = 本批运费 × (该商品实收金额 ÷ 本批实收总额)`，摊入后参与 A3 重算
7. **采购退货成本**：扣库存按 `退货数量 × 当前 avg_cost`；应付冲减按 `退货单价 × 数量`（供应商结算口径）；两者差额自动吸收为当期成本调整
8. **盘点**：差异 = 实盘 − 账面；确认时重读最新库存计算（期间有变动则提示重算）；盈亏金额 = 差异数量 × 当时均价

### B. 并发与一致性（代码层强制）

1. **库存扣减统一收口**：所有出库/入库动作（销售出库、换出、采购入库、采购退货、调整、冲正）必须走统一库存服务：PostgreSQL 事务内 `SELECT ... FOR UPDATE` 锁 inventories 行 → 校验充足 → 更新库存 → 写 inventory_records → 提交，任一步失败整体回滚；**其他代码一律禁止直接写 inventories 表**
2. **单号生成**：`前缀 + yyyyMMdd + 当日 4 位序号`——采购 CG / 入库批次 RK / 采购退货 CT / 销售 XS / 退换货 TH / 盘点 PD / 收款 SK / 付款 FK；事务内取"当日该前缀最大序号 + 1"，数据库唯一索引兜底，冲突自动重试（≤3 次）；商品编码同法（全局 MAX+1，起始 1001，无日期——商品不需要按时间翻找，单据需要）
3. **乐观锁防并发改单**：编辑提交时校验单据 updated_at 未变，否则返回"单据已被他人修改，请刷新后重试"
4. **只增不改表**：inventory_records、operation_logs 仅允许 INSERT/SELECT——应用层禁改 + 数据库账号不授予 UPDATE/DELETE 权限（双重保证）
5. **FIFO 核销**：不建核销表，单据付款状态 = 按客户/供应商全部收付款流水时间正序动态分摊推导；每次收付款变更后重算该方全部单据状态
6. **冲正重入**：修改已生效单据时同一事务内：按原明细反向冲销库存与成本（写 reverse 流水）→ 按新明细重新入库/出库（走 B1）→ 重算账款，全程原子

### C. 采购规则

1. **开单不动账**：采购单保存（在途）不产生任何库存、成本、应付变动
2. **状态机**：`在途 → 部分入库 → 已入库`；明细全部收齐（received_qty ≥ ordered_qty）自动完成；部分入库后可"结束收货"提前完成；未到货可整单取消（已预付则提示处理退款）；取消/完成后不可逆
3. **分批到货**：每次"货到了"生成一个入库批次；实收数量可改（允许超收）、实收单价可改；received_qty 按批次累计
4. **应付生成时点**：仅入库确认时按 `实收金额 + 本批运费` 生成
5. **免单直入**：无采购单直接入库（批次 purchase_order_id 为空），库存/成本/应付/最近进价逻辑与按单入库完全一致
6. **最近进价维护**：入库确认自动更新商品 last_cost_price / last_purchase_date / default_supplier_id

### D. 销售规则

1. **两种开单**：即时开单 = 提交即出库扣库存记应收；预开单 = 存为待出库（不占库存不记账），执行出库时才走 B1 并校验库存
2. **禁止超卖**：v1 全局固定禁止、无开关，库存不足一律拦截
3. **赊账约束**：赊账/部分收款必须先选客户（散客不可赊）；货即出库，差额挂客户应收
4. **最低售价**：明细改价不得低于商品 min_sale_price（未设不限），前后端双重校验
5. **作废**：仅管理员；已出库单作废整单回滚库存/成本/应收（reverse 流水），作废当日冲减销售额
6. **退换货**：单事务内完成 退回入库 + 换出扣库存（走 B1）+ 差额结算 + 应收冲减；换出库存不足整单拦截
7. **报表口径**：退货计入退货、换出计入销售，销售额净变动 = 差价；原单不改状态，"已退 X 件"由退货明细汇总

### E. 资金规则

1. **余额公式（含期初）**：`应付余额 = 供应商期初应付 + 累计入库金额(含运费) − 累计付款 − 采购退货冲减`；`应收余额 = 客户期初应收 + 累计销售金额 − 累计收款 − 销售退换冲减`；余额全部实时推导，不落表
2. **负余额 = 预付/多付**：付款超出应付即负余额，后续入库/赊账自动抵扣
3. **支付方式**：仅单据标记字段（现金/微信/支付宝/银行），v1 不做账户余额与对账
4. **收付款更正**：可改可删（删除仅管理员），每次变更记日志并重算付款状态

### F. 数据完整性

1. **精度**：金额 DECIMAL(12,2)；数量 DECIMAL(12,2)（支持 0.5kg 类小数）；均价/成本快照 DECIMAL(12,4)；界面展示统一两位小数
2. **删除保护**：被引用的基础资料不可删除（商品被单据引用、分类/品牌/单位被商品引用、供应商/客户被单据引用），可改名纠错；status 仅商品（停售）与用户（停用）有
3. **时间**：created_at/updated_at 由数据库维护；业务日期与创建时间分离（允许补录）
4. **计算收口**：库存、余额、成本、付款状态等一切数字由服务层计算，前端不传不存任何计算结果
5. **商品唯一性判定**：是否同一商品 = 是否当作同一种货收货/存放/售卖/算账。不同规格、口味、包装（单瓶 vs 整箱）分别建档；不同供应商的同款货、同款不同批次是同一商品（共用库存与移动加权均价）；code 仅是技术唯一键，不编码业务含义；v1 不做瓶箱库存联动与批次效期

## 7. 里程碑计划

| 里程碑 | 内容 | 验收标准 |
|---|---|---|
| M1 骨架 | 前后端工程搭建、登录、主布局、用户角色 | 能登录，菜单按角色显隐 |
| M2 基础资料 | 商品/分类/品牌/单位/供应商/客户（含商品复制、Excel 导入） | 完整增删改查 + 校验 |
| M3 采购 | 采购单（在途）→ 货到入库确认 → 退货 | 开单后库存不变；货到确认后库存增加、分批到货正确、成本均价正确 |
| M4 销售 | 开单出库、退货换货、库存联动、针式打印送货单 | 库存正确扣减，禁止负库存，二联送货单打印对位 |
| M5 库存+资金 | 盘点、预警、应收应付、收付款 | 盘点调整正确，账款余额正确 |
| M6 报表 | 四张报表 + 仪表盘 | 报表数字与流水核对一致 |
| M7 上线 | GUI 自动化全流程测试、Docker 部署、备份脚本、针打纸张配置与校准 | 一键启动，每日自动备份，送货单打印对位 |

## 8. 待确认决策点

| # | 决策点 | 我的建议 |
|---|---|---|
| 1 | 销售是否允许超卖 | v1 **固定禁止**、不做开关（账实一致优先） |
| 2 | 成本价/毛利对店员隐藏 | 隐藏（老板视角才可见） |
| 3 | 是否需要会员积分/储值 | v1 不做，结构预留 |
| 4 | 打印机对接 | **销售单接针式打印机**（二联二等分压感纸，v1 做）；小票热敏机 v1 不做 |
| 5 | 期初数据导入 | 提供 Excel 导入商品 + 期初库存（M2 附带，模板与校验规则见 3.1） |

## 9. 开发约定（编码时严格遵守）

### 9.1 技术栈

- **前端**：React 19 + TypeScript（strict）+ Ant Design 6 + Vite（当前稳定大版本）；服务端状态用 **TanStack Query v5**，全局轻状态（token/用户/权限）用 **zustand**，路由 **React Router v7（library 模式）**（按页面懒加载），HTTP 用 **Axios** 统一封装
- **后端**：NestJS 11 + Prisma 7 + PostgreSQL 17（**Node 24 LTS，本机已装 24.20.0**，monorepo 各包 `engines` 字段锁定 `>=24`）；参数校验 **zod**（schema 为 DTO 类型与校验规则的唯一事实源，自写全局 ZodValidationPipe 接入）
- **认证**：JWT（有效期 7 天，payload 含 userId/roleId/name）+ bcrypt 密码哈希
- **版本策略**：开工时锁定以上大版本（pnpm 依赖写死），v1 开发期间不主动升级大版本；选型原则 = 框架跟当前主流稳定版（API 模式不落伍），基础设施（数据库/ORM）取上一个大版本（生产验证最充分）；具体小版本以 `npm view <pkg> version` 实查为准
- **NestJS 12 评估备忘**：v12（2026 Q3 发布，全包 ESM 迁移 + Standard Schema + CLI 重构）刚出、生产验证不足，v1 不采用；待 12.x 沉淀约半年（≥12.3 且生态兼容报告稳定）或需要其特性时再评估升级

### 9.2 工程结构

```
butler-pro/
├── pnpm-workspace.yaml      # packages: [client, server, packages/*]
├── tsconfig.base.json       # 共享 TS 配置（strict 等），各包 extends
├── .gitignore / .env.example
├── docs/                    # 需求文档
├── packages/
│   └── api-contracts/       # @butler/api-contracts：全部 API 契约（zod schema + 端点定义 + 错误码联合类型）
│       └── src/             #  纯 zod/TS，无任何框架依赖；tsc 预构建输出 dist（main/types 指向 dist）
├── client/                  # @butler/client：React 前端
│   └── src/
│       ├── api/             # 类型化 apiClient 封装 + TanStack Query hooks（按模块一文件）
│       ├── components/      # 全局复用组件（搜索表格、金额展示、打印视图等）
│       ├── hooks/           # 通用 hooks（usePermission 等）
│       ├── pages/           # 页面，按菜单模块分目录；页面私有组件留在页面目录内，跨页复用才提升到 components/
│       ├── store/           # zustand（auth）
│       ├── utils/           # 纯函数工具（金额格式化、大写金额转换等）
│       └── router.tsx       # 路由表 + 守卫
│   # 不建 types/（业务类型一律 import 自 @butler/api-contracts）；不建前端单测目录（质量靠 Playwright）
└── server/                  # @butler/server：NestJS 后端
    ├── prisma/              # schema.prisma + migrations + seed.ts（Prisma CLI 标准位置，勿放 src/）
    └── src/
        ├── common/          # guards / filters / interceptors / decorators / zod-pipe
        ├── config/          # @nestjs/config 类型化配置（env 解析集中于此）
        └── modules/         # auth / product / purchase / sale / inventory / fund / report / system
            └── <module>/    # controller + service（schema 全在 @butler/api-contracts，模块内不重复定义；模块私有内聚类型就近放模块内）
```

**工程规则：**

- **monorepo 工具：纯 pnpm workspace，不用 Turborepo/nx**——3 个包、全量构建秒级、单人开发，编排工具的缓存与任务图无收益；`pnpm -r build` 原生拓扑序自动保证 contracts 先构建。升级触发条件（任一满足再引入 Turborepo，迁移仅需加 turbo.json、零结构改动）：包数 > 5、全量构建 > 1 分钟、多人协作
- 根 `package.json` 聚合脚本：`dev`（`pnpm -r --parallel dev`，contracts tsc --watch + server + client 并行）/ `build` / `lint` / `typecheck` / `test`
- **watch 边界**：contracts 变更后 client（Vite）热更自动生效；server 需手动重启（约 3 秒，schema 变更低频，接受此成本）
- pnpm monorepo，包 scope 统一 `@butler/*`，包间依赖用 `workspace:*` 协议
- **api-contracts 是标准预构建包**（`tsc` 输出 dist，main/module/types 三入口指向 dist）——server 的 NestJS 构建只认编译产物，不预构建会导致类型解析失败；开发时用 `pnpm -r --parallel dev`（contracts watch + server + client 并行）
- 所有 API 的 zod schema **只**存在于 `@butler/api-contracts`，server 模块与 client 一律从该包 import，禁止复制粘贴 schema
- **契约包内部禁止循环导入**（已踩坑：子模块从 index 导入公共件形成循环，CJS 打包产物求值顺序错乱导致 server 启动即崩）：公共构件下沉到独立文件（endpoint.ts / constants.ts），子模块之间、子模块与 index 之间一律从**具体文件**导入
- `GET /api/health` 健康检查端点（compose healthcheck 用）
- M1 起即 `git init`（当前目录尚非 git 仓库）；.gitignore 覆盖 node_modules / dist / .env
- TypeScript strict 全局开启；ESLint + Prettier 统一风格；dev 模式下 client 的 Vite 将 `/api` 代理到本地 server

### 9.3 API 与端到端类型安全

- **全 POST + RPC 风格路径**：所有请求统一 `POST /api/<模块>/<动作>`（如 `/api/product/list`、`/api/sale/execute-delivery`），参数一律放 body——内部系统无缓存/第三方对接需求，统一格式换取最低出错率；**防重复提交**：提交类按钮点击后立即 loading 置灰，关键单据由单号唯一约束兜底。**GET 例外清单（协议端点，非业务端点）：仅 `GET /api/health`**（探活需被 compose healthcheck/浏览器直开/运维 curl 天然消费）；任何新增业务端点（含只读查询）一律 POST，不设其他例外
- **响应协议**：
  - 成功：`HTTP 200 { code: 'OK', message: '', data }`
  - 业务失败：`HTTP 200 { code: '错误码常量', message: '可直接展示的中文', data: null, details? }`——**message 给人看（默认 toast），details 给程序用（分支/定位字段）**：`details` 可选，仅在需程序化处理时返回；`VALIDATION_FAILED`（zod 校验失败）统一 `details: [{ field, message }]`（与 zod issues 一一对应，前端映射进 AntD 表单定位字段）；其他错误码按需自定义 details 结构，需分支处理的在 api-contracts 可选声明 details schema（TS 类型默认宽泛，声明即收窄）
  - **401 / 403 / 500 保留真实状态码**（系统层错误不混入业务层）：401 未登录/token 过期 → 拦截器统一清登录态跳登录；403 无权限 → 统一提示；500 系统异常 → `{ code: 'SYSTEM_ERROR', message: '系统繁忙，请稍后重试' }`
  - **code 为常量字符串，按模块嵌套组织**：`ERR.AUTH.UNAUTHORIZED`、`ERR.PRODUCT.IN_USE` 这样的访问路径（IDE 按域补全），**叶子值保持扁平大写下划线**（`'AUTH_UNAUTHORIZED'`、`'PRODUCT_IN_USE'`——wire format / 日志 / grep 友好）；成功为 `'OK'`；定义于 api-contracts 并导出 `ErrorCode` 联合类型（递归压平叶子值），前端分支处理有完整类型提示（多数业务错误统一 message.error 即可，少数场景如库存不足、名称重复按 code 分支）
- **请求追踪**：后端全局中间件生成 requestId（短随机串），贯穿该请求全部日志并写入响应头 `X-Request-Id`；**响应体不加 requestId/path/timestamp**（响应体字段必须有前端消费方）；HTTP 500 的 toast 附带 requestId 后 8 位（如"系统繁忙，请稍后重试（编号 a1b2c3d4）"），报障时按编号检索日志
- **常量与枚举规范（防字面量漂移）**：一切跨端字符串常量（状态、模块名、动作名、错误码等）的**唯一事实源 = api-contracts**（constants.ts 等），前后端业务代码禁止散写字符串字面量；**封闭小集合**（如用户状态）在 DB 层用 Prisma enum 加约束，**开放增长集合**（如日志模块/动作，随里程碑扩充）DB 层用 varchar + 契约常量做类型层锁死；DB 存量数据映射回契约类型时用显式收窄（as LogModule 等）并给中文映射留 `?? 原值` 兜底
- **端到端类型安全（契约模式）**：`packages/api-contracts` 定义每个端点的 `{ path, body/query 的 zod schema, response 类型, 可能的业务错误码 }`，为前后端唯一事实源——后端 controller 消费同 schema 校验并按契约约束返回类型，前端类型化 apiClient 按契约推导入参/出参类型并对接 TanStack Query；schema 变更时前后端不一致处直接编译报错。**不用 tRPC**（需换/适配 NestJS，得不偿失）、**不用 OpenAPI codegen**（与 zod 双份定义）；dev 模式下 apiClient 对响应做 zod 运行时校验（后端违约即暴露），生产关闭
- **时间字段序列化**：API 时间字段由后端直接输出格式化字符串——datetime `YYYY-MM-DD HH:mm:ss`、date `YYYY-MM-DD`，前端纯展示、不解析不转换（彻底规避 Prisma ISO 序列化的时区错位）；输入同步接受 `YYYY-MM-DD` 字符串；契约 schema 中时间字段为 string + 格式校验
- **导出**：列表/报表导出由前端生成（xlsx 库，取当前筛选条件全量数据），单次导出上限 10000 条，超出提示缩窄条件
- **文件流接口**：Excel 导入走 multipart/form-data、下载/导出返回二进制流（`responseType: 'blob'`），均不走 JSON 契约；文件流接口的业务错误仍是 JSON 响应体（code/message），前端按 content-type 区分处理
- **时区**：本项目仅服务东八区——数据库存本地时间（timestamp 无时区），全链路不做时区换算；业务日期（单据日期）与创建时间分离，允许补录
- **Prisma 约定**：schema 为表结构唯一事实源（与第 5 节一致）；开发用 `prisma migrate dev`，部署用 `prisma migrate deploy`；**外键一律 RESTRICT 不级联删除**（删除保护由应用层按规则 F2 校验）；复杂业务操作（出入库、冲正、退换货）必须包在 `$transaction` 中

### 9.4 前端约定

- **请求封装**：Axios 实例统一注入 `Authorization: Bearer <token>`（token 存 localStorage）、全部 POST + JSON body、timeout 统一 30s；响应拦截器按序处理——HTTP 401 → 清登录态跳登录页；403 → 提示无权限；500 → 提示系统繁忙；超时 → 提示"请求超时，请重试"；`code !== 'OK'` → 默认 `message.error(message)`（特殊错误码按契约联合类型分支处理）；成功返回 `data`
- **重试策略**：mutation（开单/改库存等写操作）**绝不自动重试**（防重复开单，防重靠按钮 loading + 单号唯一兜底）；query 自动重试 1 次
- **TanStack Query 约定**：queryKey 首位 = 模块名（如 `['product', 'list', params]`）；写操作成功后按模块 invalidate（`invalidateQueries({ queryKey: ['product'] })`）；**错误 toast 由拦截器唯一弹出**，业务代码 catch 内不重复弹（自定义提示的错误码先关默认弹窗）；列表 loading 统一由 isFetching 驱动 Table
- **路由守卫**：未登录访问任何页面跳 `/login`；按权限码（见 5.7 矩阵）控制菜单显隐与页面可达，前端隐藏仅为体验，后端才是真校验
- **权限消费**：`usePermission(code)` hook + 权限码常量（api-contracts 导出 `PERMISSION_CODES` 与两角色权限集合）——按钮级（作废、库存调整入口）与列级（成本价、毛利列）显隐统一走它，不散写 `role === 'admin'` 判断
- **路由与 auth store**：路由树 = `/login` + 主布局嵌套路由（各模块页面懒加载）；zustand persist 持久化 token/用户/权限；路由守卫：无 token 跳登录、`mustChangePassword` 引导改密
- **错误提示桥**：AntD 6 的 message 必须在 `App` 上下文内取实例——`App.useApp()` 取得的 message 注册给 axios 拦截器（桥接模块），拦截器"唯一弹点"由此落地；HTTP 401 由桥接逻辑清 auth store 并跳登录
- **ErrorBoundary**：路由树顶层包裹，组件异常显示兜底错误页而非白屏
- **金额与日期展示**：金额统一组件（两位小数 + 千分位，如 ¥12,345.60）；**大写金额转换工具函数**（送货单打印用）；日期统一 dayjs（AntD 内置），仅用于选择器与展示格式化、不做时区转换
- **图表**：ECharts（echarts-for-react 封装），仅用于仪表盘趋势图与销售报表——按"最成熟生态"原则选定
- **开单页键盘流**：搜索框回车 = 选中首个结果加入购物车 → 焦点跳数量框可直改 → 回车确认，全程可不碰鼠标（高频页面键盘优先）
- **表单**：AntD Form 自带校验，规则与后端 zod schema 保持一致（人肉对照，后端为准）；金额输入用数字输入框并统一两位小数展示
- **组件复用**：列表页（搜索区 + 表格 + 分页）抽成通用组件；所有打印/导出视图独立组件，不复用页面布局

### 9.5 后端约定

- 所有入参经 zod schema 校验（全局 ZodValidationPipe）：schema 同时是 DTO 的 TS 类型来源（z.infer）；校验失败返回 `code: 'VALIDATION_FAILED'` + `details: [{ field, message }]`（字段级，供前端表单定位）；**不用 class-validator**（维护长期停滞、嵌套校验依赖装饰器易静默失效）；前端 AntD rules 与后端 schema 规则保持一致（双重校验）
- **库存扣减**：统一走库存服务，事务 + `SELECT ... FOR UPDATE` 行锁，杜绝并发负库存；所有库存变动必须产生 inventory_records 流水；**其他代码禁止直接写 inventories 表**（规则 B1）
- **成本计算**：移动加权平均，仅入库时重算（公式见规则 A3）；出库/退换按当时均价快照写入明细 cost_price（A4）
- **权限**：接口层角色 Guard 按权限码校验（不信任前端）；敏感字段（成本价、毛利、最近进价）按角色过滤输出
- **日志**：登录、作废、删除、修改已生效单据、库存调整、盘点确认、角色变更等关键操作写 operation_logs
- **模块依赖方向**：`sale / purchase / inventory → product → prisma`，跨模块只通过对方 service 调用、禁止循环依赖；common 不反向依赖任何 module（inventory 服务是库存唯一入口，规则 B1）
- **数据库入口（PrismaService）**：Prisma 7 经 driver adapter 连接（`@prisma/adapter-pg` + `pg`，连接串取自 ConfigService）；`PrismaModule` 为 `@Global()` 全局模块，PrismaService 是全系统唯一数据库入口，随优雅停机断连
- **认证体系**：`@nestjs/jwt` + `bcryptjs`（Windows 无原生编译风险）；JwtModule 有效期 7 天，payload 含 userId/username/name/roleId/permissions；**手写 Guard 不用 passport**——`JwtAuthGuard`（全局，校验 Bearer token，`@Public()` 装饰器豁免 login/health）+ `PermissionsGuard`（全局，消费 `@RequirePermissions('product.view')` 装饰器元数据）；`@CurrentUser()` 取请求用户
- **登录限流**：内存限流（单实例够用），同 IP 15 分钟内最多 10 次失败尝试
- **CORS 关闭**：dev 走 Vite 代理、prod 走 nginx 反代均为同源，不开 CORS
- **优雅停机**：`enableShutdownHooks()`，PrismaService `onModuleDestroy` 断开连接
- **日志**：统一 Logger 封装（继承 NestJS ConsoleLogger）注入 requestId context（AsyncLocalStorage 贯穿请求），禁止业务代码散用 console；关键操作照旧写 operation_logs
- **配置读取**：@nestjs/config 全局 ConfigModule 统一注入，业务代码禁止散读 process.env
- **索引约定**：所有外键列建索引；大表组合索引——`inventory_records(product_id, created_at)`、`sales_orders(customer_id, sale_date)`、`purchase_orders(supplier_id, order_date)`、`payment_records(customer_id, biz_date)`、`payment_records(supplier_id, biz_date)`；products 的 search_text 不建索引（千级 LIKE 全表扫毫秒级）
- **系统初始化**（首次部署自动执行）：管理员账号 admin（首登强制改密）、管理员/店员两角色及权限矩阵、预置常用单位 14 个

### 9.6 测试约定

- **测试分层**：纯逻辑（均价公式、FIFO 分摊、单号生成、运费摊销、search_text 生成）= 不连库的单测；事务类（库存扣减并发、负库存拦截、冲正重入）= Docker 起 PostgreSQL 测试库的真实集成测试（`$transaction` 与行锁行为必须真库验证）
- **单元测试（Jest）**：必须覆盖四个核心服务——库存扣减（含并发与负库存拦截）、移动加权均价（含边界：结存为 0、退货）、FIFO 核销、冲正重入；改这些服务必须带测试
- **测试数据**：`prisma seed` 提供基础数据（预置单位、角色、示例商品/客户），测试库独立 seed，不污染开发库
- **全流程测试（M7）**：**Playwright** 浏览器自动化走真实业务闭环：建商品 → 采购入库 → 销售出库 → 退货换货 → 盘点 → 收付款 → 核对报表数字

### 9.7 部署约定

- **Docker Compose** 三服务：`postgres`（数据卷持久化）+ `server`（NestJS，`prisma migrate deploy` 后启动）+ `nginx`（托管 client 静态文件，`/api` 反代到 server）；对外仅暴露 80/443
- **环境变量**（.env，不进仓库）：`DATABASE_URL`、`JWT_SECRET`、`PORT`；dev/prod 各一份
- **备份**：宿主机 cron 每日 02:00 `pg_dump` 到备份目录，保留 30 天；恢复流程写进部署文档
- **首次上线 checklist（按序）**：`compose up`（含 PostgreSQL）→ `prisma migrate deploy` → 系统初始化（admin/角色/单位自动创建）→ Excel 导入商品与期初库存 → 修改 admin 密码 → 手动触发一次备份验证 cron 生效
- **开发库**：根目录 `docker-compose.dev.yml` —— postgres:17 容器（数据卷持久化、TZ=Asia/Shanghai、账号与 server/.env 的 DATABASE_URL 一致），`pnpm db:up` / `pnpm db:down` 管理
- **代码规范落地**：ESLint 9（flat config，typescript-eslint）+ Prettier 配置于根目录，各包 `lint` script 真实生效
- **网络形态**：公网部署 = 域名 + HTTPS（Let's Encrypt 或云商免费证书）；**纯店内局域网使用 = 内网 IP + 80 端口即可**（免域名免证书），但两种形态下 PostgreSQL 端口绝不对外暴露（仅容器内网互通）
- **打印部署**：打印电脑安装针打驱动 + 自定义纸张"送货单 241×140"；v1 仅销售单接针式打印机——浏览器打印实现（`@page` 自定义纸张 241mm×140mm、页边距 0），二联压感纸由打印机一次击打两层，软件无需感知联数；支持上下/左右偏移微调校准（设置存本地）；采购单导出 PDF/长图；其余单据打印 v1 不做

### 9.8 实施基线与顺序

**已完成的骨架基线**：三包 monorepo（契约预构建 / NestJS 11.2.3 / Vite 8 + React 19.2.8 + AntD 6.6.2）、统一响应协议与错误码嵌套常量、zod 校验管道、requestId 响应头、health 端到端验证通过、Prisma schema（users/roles）生成通过、NodeNext 模块解析。

**已批准的补充清单（按序执行）**：

| 档 | 项 | 内容 |
|---|---|---|
| A 阻塞 | A1 | 开发库：docker-compose.dev.yml + migrate 首跑 |
| A 阻塞 | A2 | PrismaService（driver adapter）全局模块 |
| A 阻塞 | A3 | seed.ts + tsx（角色矩阵 + admin 账号） |
| A 阻塞 | A4 | Auth 体系（登录/JWT/Guard/权限装饰器） |
| B 结构 | B4 | 权限码常量入契约 + usePermission hook |
| B 结构 | B1 | 路由树 + auth store + 登录页 + 主布局（菜单按权限过滤） |
| B 结构 | B2 | 错误提示桥（App message ↔ 拦截器） |
| B 结构 | B3 | requestId 贯穿日志（统一 Logger） |
| B 结构 | B5 | git 基线提交 |
| C 卫生 | C1~C5 | 关 CORS / 优雅停机 / 登录限流 / ESLint+Prettier 落地 / ErrorBoundary |

### 9.9 开发环境已知问题与处置（踩坑记录）

**① Vite dev server watch 状态损坏（已发生 2 次）**

- 症状：页面行为/内容与磁盘代码不一致（白屏、旧模块、旧文案）；HMR 日志声称已更新但 curl 模块 URL 返回旧转换产物；或进程直接崩溃（require MODULE_NOT_FOUND）
- 根因：Windows + 频繁批量文件变更（尤其是编辑风暴 + 契约包 dist 重建）后，Vite 的文件监听/模块图失效
- 处置：**发现"改了没生效"先重启对应 dev server**，再用 `curl http://localhost:5173/src/<文件>` 校验服务内容与磁盘一致后继续排查其他问题，避免误判为代码 bug 白耗时间
- 预防：契约包重建（dist 变更）后顺手重启 server（它 require 的是编译产物）；同规则适用于 client

**② Prisma 生成客户端后编辑器类型不识别**

- 症状：`prisma generate` 后 VSCode 仍报旧类型/找不到新模型字段
- 处置：重启 TS 语言服务（VSCode 命令面板 "Restart TS Server"）；编译层 `tsc --noEmit` 是准的，以它为准

**③ 契约包循环依赖（已发生 1 次，规则已写入 9.2）**

- 症状：server 启动即崩 `PageQuerySchema is not defined`（CJS 产物求值顺序错乱），ESM 下可能静默正常更具迷惑性
- 处置：公共构件下沉独立文件，子模块从具体文件导入；见 9.2 工程规则

**④ pnpm 安装脚本默认被拦**

- 症状：装依赖后 Prisma 引擎/esbuild 二进制缺失，构建或 generate 报错
- 处置：pnpm-workspace.yaml 的 `allowBuilds` 已白名单 `@prisma/engines / esbuild / prisma`；新增含安装脚本的依赖时同步补白名单

**⑤ git CRLF 警告**

- 提交时大量 "LF will be replaced by CRLF" 警告为 Windows 换行符提示，无害可忽略；如需消除可加 .gitattributes 统一 `* text=auto eol=lf`
