# ProTable 统一表格组件

> TanStack Table v9（@tanstack/vue-table）headless 引擎 + 自有皮肤与编辑域。2026-10-03 定稿。
> 双形态：`mode='display'`（默认，数据表格）与 `mode='entry'`（开单表格，显式传值才启用）。
> 演示页：`/dev/pro-table`（默认 display；`?mode=entry` 开单形态；`?fixed=1` 固定行；`?real=1` 真实商品候选）。
> 生产样例：display = `pages/product/List.vue`；entry = `pages/sale/Pos.vue`。

## 1. 什么时候用

| 场景 | 用什么 |
|---|---|
| 列表/查询展示（排序/选择/分页/固定列） | **ProTable（display）** |
| 开单明细、单据行内录入（键盘流/候选/校验标记/固定行文档） | **ProTable（entry）** |
| 只读文书 / mini 表（单据详情明细、关联单据、抽屉速览） | **ProTable（display 最小配置）**：`:column-settings="false"` + `:pagination="false"`（序号按需 `:show-index`）；弱值降噪走槽位 `text-weak` |
| 打印视图（精确分页/物理墨） | 原生 `<table>` + 打印 CSS |

**唯一表格物种**（2026-10-04 大统一；2026-10-07 `.doc-table` 工具类退役补全）：AG Grid DataTable、EntryTable、table-kernel 已全部退役删除，只读文书类也随之归一——一切页面（除打印豁免）归一 ProTable。

## 2. 架构分层

```
ProTable.vue          皮肤 + 编辑域（DOM 结构/样式/事件编排/键盘流装配）
use-table-engine.ts   引擎装配：features 注册、状态桥（受控/内部切片）、持久化接线
features.ts           PRO_FEATURES 单例：columnSizing/Visibility/Ordering/Pinning +
                      rowSorting/Selection/Pagination（排序分页行模型）
column-defs.ts        ProColumn → TanStack ColumnDef 转换（sortDescFirst:false 等）
table-persistence.ts  列宽/显隐/顺序 localStorage（STORAGE_NS='butler-entry-table'，
                      与 EntryTable 旧 key 兼容——同 persistenceKey 值共享落盘）
ColumnSettingsPanel.vue  「配置展示列」三分区面板（裸 SortableJS，见第 9 节）
use-column-resize.ts  拖宽（rAF 直写 colgroup）/双击自适应/Shift 补偿/键盘微调
use-active-cell.ts    激活格状态与键盘流（entry）
use-suggest.ts + suggest-geometry.ts + ProSuggestLayer.vue   候选层（Teleport body+fixed，坑㊵）
cell.ts / highlight.ts / suggest.ts   编辑域纯函数（写格/净化/命中高亮）
```

**形态定格**：`mode` 是构造期常量（setup 一次定格），运行期切换不受支持——features 装配与编辑域挂载都按它分支。两形态共用 PRO_FEATURES 单例（静态注册表），差异全部走 options 开关（entry 关排序/分页/选择）。

## 3. 心智模型（三条）

1. **数据归消费方**。display 整组替换即可；entry 组件**原位写行对象**（不换身份——行对象身份是激活格归属依据，map/spread 重建即打断编辑丢焦点），增删行经 `insert-row`/`delete-row` emit、消费方同步 splice。
2. **v-model 切片受控、内部切片自持**。sorter/selectedKeys/page/pageSize 走受控（prop 进 + update:* 出）；列宽/显隐/顺序/固定归表格自持（持久化与 `column-*-change` 事件外抛）。同 tick 连发多次受控更新有竞态防线（坑㊾，intent 合并）。
3. **remote 开关对齐 usePagination 服务端流**。`remote` 时排序/分页只外抛不本地重排；数据/总数由服务端给（铁律 9 计算收口）。

## 4. 最小示例

display（商品列表范式）：

```vue
<pro-table
  row-key="id" selectable remote :loading="isFetching"
  :data="rows" :columns="columns"
  :pagination="{ mode: 'remote', total }"
  v-model:selected-keys="selectedKeys"
  v-model:page="page" v-model:page-size="pageSize"
  @row-dblclick="onRowDblclick"
/>
```

entry（POS 开单范式）：

```vue
<pro-table
  mode="entry" caption="销售明细" persistence-key="sale-pos"
  :columns="columns" :data="lines"
  :cell-errors="cellErrors" :summary="totals" summary-label="合计"
  @insert-row="insertRow" @delete-row="removeRow" @copy-row-above="copyRow"
/>
```

## 5. Props / Emits / Expose

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| mode | 'display' \| 'entry' | 'display' | 形态（构造期定格） |
| data | Row[] | 必填 | 行数据（entry 原位写；display 整组替换） |
| columns | ProColumn[] | 必填 | 列定义（见第 7 节） |
| rowKey | string \| fn | 行下标 | 行主键；display 强烈建议给（选择/固定/DOM 复用） |
| loading / empty | boolean / string | false / '暂无数据' | 加载遮罩 / display 空态文案 |
| persistenceKey | string | — | 列宽/显隐/顺序落盘键（不传则本次挂载内有效） |
| columnSettings | boolean | true | 「配置展示列」入口 |
| autoBaseline | boolean | true | 首启自适应基线（display）：数据首到手对未定制定宽列按内容定默认宽（内存层；demo 回归载体显式关） |
| sorter + remote | ProSorterState / boolean | — / false | v-model:sorter；remote 只外抛不重排 |
| selectable + selectedKeys | boolean / 键数组 | false | 行选择（需 rowKey）；v-model:selected-keys |
| activeRowKey | 键值 \| null | — | 当前行（display 主从联动，2026-10-08）：外部驱动单选高亮（键形态 = rowKey 取值，String 归一比较）；主色浅底与 entry 激活行/已选行同源 token，悬停不覆盖、固定列随行同色；点行开合归消费方（配 row-click），再点同行 = 收起是消费方语义 |
| pagination | {mode:'local'\|'remote', total?, pageSize?} \| false | false | 分页；remote 只渲染分页条外抛 |
| page / pageSize | number | — | v-model:page（1 起）/ v-model:page-size |
| showIndex | boolean | false | display 序号列（entry 恒有） |
| fixedRows | boolean | false | entry 固定行文档（隐藏 ⊕⊖/禁 Ctrl+D/末格不插行） |
| cellErrors | ProCellError[] | — | entry 校验标记（每次传**新数组**；输入即撤/行增删全清） |
| summary / summaryLabel / summaryNote | 段数组 / string | — / '合计' | 表外合计条（消费方算好格式化文本） |

Emits：entry 域 `active-cell-change` / `cell-change` / `insert-row` / `delete-row` / `copy-row-above`；display 域 `row-click` / `row-dblclick`（带落点列 key，可豁免操作列）；受控 `update:sorter|selected-keys|page|page-size` + `selection-change`；列工程 `column-width-change` / `column-visibility-change` / `column-order-change`。

Expose：`focusCell(row, key)`（entry 编程聚焦/校验定位）、`getSelectedRows()`（display，跨页不在当前 data 的行不含）、`clearSorter()`。

## 6. display 形态行为

- **排序**：表头点击三态 asc → desc → 无（lucide 三态图标 + aria-sort）；本地比较默认 asc 优先（v9 对数值列默认 desc-first 已钉死为 false）；数值列**必给 sortValue**（否则按字符串排）。remote 模式点击只外抛。
- **选择**：行首 checkbox 列 + 表头三态全选（当页全选/清空当页）；跨页保持已选（键形态 = rowKey 取值）；`selection-change` 附带当前数据内可解析的行对象。
- **分页**：antd 惯例分页条（共 N 条 + NPagination）；local 全量在手客户端切片；remote 只外抛翻页；改 pageSize 回第 1 页。
- **固定列**：`fixed: 'left'|'right'`（sticky；**固定列必须定宽**——偏移按列宽算）。滚动到边时固定侧阴影渐显。表格总宽恒 ≥ 容器宽（欠溢出余量由填充列/弹性列吃掉，见第 9 节），右固定列永不脱离容器右缘。**左固定区是整体**（前导列 + 左固定数据列）：边缘（滚动阴影）挂在区内最后一列——有左固定数据列时为该列，无则**兜底到序号列**（无序号列再 checkbox 列），前导列与数据固定列同为一等固定公民（AG Grid selection/序号列同款）。
- **空态**：display 无数据渲染**覆盖层**（AG Grid ag-overlay / MUI GridNoRowsOverlay 同构，2026-10-03 用户定稿替换旧占位行）：住在 `pt-body` 锚层（wrap 的定位锚父、不在滚动容器内——横/纵向滚动都不带走）、让开吸顶表头、框满剩余数据区、文案**相对视口居中**（旧占位行按整表宽居中，横向溢出时偏出视口）、`pointer-events:none`（无行 hover 反馈、不挡表头排序/手柄/面板）。**加载遮罩与空态同框**（同一矩形内各自居中，spinner 中心 = 空态图标中心，加载→空切换零跳动；分页条不入蒙层——antd Spin 同款；表头保持可见可交互）。空表时横向滚动条保留（AG Grid/MUI/antd 一致：列头可够到、手柄可用）。
- **空值留白（2026-10-08 定稿，原 '—' 占位符退役）**：空值（null/undefined/format 空串）显示空白，不显任何占位符。

## 7. ProColumn 字段速查

身份与尺寸：`key`/`title`/`width`/`align`/`minWidth`。展示：`sorter`/`sortValue`/`sortFn`/`fixed`/`format`/`weakWhen`/`slot`/`bleed`。编辑（entry）：`editable`/`lockedWhen`/`placeholder`/`inputMode`('text'|'decimal'|'numeric')/`minimalDecimal`/`emptyDefault`/`min`/`max`/`warnZero`/`warnBelow`。面板：`resizable`/`hideable`/`defaultHidden`/`movable`（false = 位置墙）。候选与联动：`suggest`（见 ProSuggest）/`onChange`。

**slot 格默认格内衬（2026-10-08 定稿）**：slot 单元格默认吃与文本格同 token 的左右内衬（`--pt-cell-pad-x`，display 12px / entry 8px 随密度自动）——操作列等内容不再贴边，且与相邻文本列值基线对齐（此前 slot 值贴格缘 vs 文本值 12px 的隐性错位一并修正）；整格自绘背景/满格交互等贴边自理场景声明 `bleed: true` 退出。消费方 slot 内容不要再自带左右 padding。

decimal 列净化/归一与 MoneyInput 同源（`utils/money-input.ts`）；金额列 canonical 定宽两位小数，数量/折扣率 `minimalDecimal: true`。

**列头扩展槽 `#header-<key>`**（2026-10-06，首案例 = 销售开单批量涂刷入口）：消费方提供该具名槽即渲染在 `.pt-th-comp` 标题之后（排序指示之前）——列头挂轻量工具（图标/按钮）的通用位；不提供零开销。渲染内容自担 `flex-none`（不参与标题截断预算）、自行 stopPropagation（th 有排序点击，entry 模式虽空转、display 模式务必拦）。两形态通用。

## 8. entry 形态行为

键盘流（Enter/Tab 跳格、Shift 反向、↑↓ 换行、Home/End、Ctrl+D 抄行、Esc 回退）、候选层（Teleport body+fixed、贴锚格正下方、滚动即关、点击重开；**统一逐帧跟随锚格（2026-10-05 开单页税率弹窗偏移定稿）**——层开着每帧比对锚格 rect，任何位移来源（激活结算帧的 focus 揭示滚动、布局位移、n-scrollbar 一族 transform 滚动不派发 scroll 事件）都重定位贴合，值相同零写入；原生滚动事件仍关层（注意力信号），跟随只兜无事件位移。同批修正：estimateHeight 表头高仅计多列表格形态（简单列表无 thead，恒加 34 曾令上翻按虚高定位留假空隙）、演示页折扣率列配 openOnActivate 税率孪生做回归载体）、校验标记、锁定双形态、空行留白规则（行生效才显示派生值）。**空态/加载态弹层级规格（2026-10-05 定稿，与面级空态 .pt-empty 同语言的缩小版——今后无数据/loading 一律套面级/弹层级双规格不再各自发明）**：空态 = 16px inbox 图标 + 主行（emptyText 单句）+ 次行"回车跳下一格"（键盘流教学，状态机固定行为全 suggest 通用）双向居中；加载态 = 骨架行 shimmer（表格形态真表头 + 2 条与结果行同形的占位条，简单列表 2 条错落宽度），形状即语言（GitHub/Linear 搜索下拉通行做法）；两态同预算 SG_HINT_H 102（表头+2 行）互切零跳动、比旧文字态 68 更贴近首屏结果高；shimmer keyframes 在 index.css 顶层（@theme 动画 token 随工具类消费剪枝、纯 CSS 消费不计数）；e2e 结果门槛选择器须 `:not(.is-skel)`（骨架行是 tbody tr）。**基线视同空（2026-10-05 全四面定稿）**：列声明 `baselineBlankWhen`（行谓词，如 !isEffectiveLine）且值 = emptyDefault → 该格按空呈现。基线相等是**数值比较**（cell.ts isBaselineValue 单源——字符串形态枚举白名单已被用户质询否决：'0.00' !== '0' 两度咬人即枚举不全之祸，数值域比数值任何文本形态全命中；空串显式不等防 Number('')===0），组件三面统一处理（浏览文本留白、零值/下限警示不触发——红 0 是真决定的确认提示、编辑初值从空开始，editValue 代理走原生 v-model 保 IME 守卫）；第四面 suggest 非打字入口有值判定（hasActivatableValue）与 Ctrl+D 空行判定共用同源，基线态也该弹的列显式 `activateOnBaseline`（税率：法定档速选在基线 0 有用；单价不声明）。值层全不动（blur 落基线/参与计算照旧）。勿在 format 里手写基线守卫。适用：数量/单价/折后单价/折扣率；税率不用（基线 0 与"0%（免税）"面板配套可见）。以上行为契约语义全部承继 EntryTable 时代（该组件已于 2026-10-04 退役删除，本 README 即唯一 canonical）。

差异点：行号列宽 56 恒定；合计条改表外 summary 段（与列解耦，不随列序/横滚动）；`cell-change` 表级事件（AG Grid cellValueChanged 范式，列级联动仍走 onChange）。

## 9. 列工程（两形态通用）

- 拖宽（AG Grid v36 源码语义）：手柄规格 8px 命中区、col-resize、刻度常显 2px × 35% 表头高/垂直居中/中性灰（前景 15% 混色，v36 原值；长度两轮走查定稿 35%——display 40px 表头 × 35% = 14px 恰为标题字高）、无 hover 变色（源主题零条交互态规则）——**display 画刻度；entry 满格线形态不画（2026-10-05 用户定稿：竖线即 affordance，AG Grid 结构层默认同款取舍），命中区与交互全保留，focus-visible 时恢复主色刻度**；键盘焦点刻度主色是超出 AG Grid 的可达性补充（手柄支持 ←→ 微调）。**末列（非右固定）手柄钳制为全内置**（is-last，right:0）：单表结构里绝对定位外伸计入可滚动区域，骑界 3px 会撑大 scrollWidth、滚到最右表格右缘与滚动条间留 3px 白缝（AG Grid 多容器手柄不在滚动元素内不付此代价）——命中区等宽整体内移、刻度贴边界位置不变，零损失。**手柄归属**：非右固定列**恒有**右缘手柄——末列也不例外（源码 resize 元素每列都在、唯一隐藏条件 resizable:false，无末列抑制；早期"末列右缘不挂"是 MUI/antd 派遗留，造成取消固定后的末列无任何调宽入口的功能死角，2026-10-03 修正）；**右固定列挂左缘**（.ag-grid-pinned-right-cells 定位规则同构，左缘手柄调的是固定列自己）且**拖拽方向取反**——拖左=加宽（normaliseResizeAmount 同款），键盘 ←→ 随侧镜像；首列左缘（表格外缘）不挂。**缝两侧手柄各归其半（seam split，2026-10-04）**：中心↔右固定的缝上两把手柄各骑界 ±3 会重叠 6px、右固定 z3 全胜致中心列仅剩 2px 有效区（用户复现拖拽冲突）——右邻是右固定列的右缘手柄收进本列（is-seam）、左缘手柄一律收进本列（left:0），缝处 16px 交互带左右各 8px 零重叠，两颗刻度相邻成 4px 双刻度（"此缝两侧可调"；2026-10-05 曾试各退 4px 留呼吸，用户否决回归连体）；中心列之间维持单柄骑界（一缝一柄无冲突，骑界给最大命中）。拖拽中无浮标（2026-10-03 移除）。rAF 直写 colgroup、实时跟手；双击 = 自适应内容宽（钳 [minWidth, 480]）；Shift+双击 = 重置回定义宽；Shift+拖拽 = 邻列补偿（总宽不变）。**固定列调宽上限**（AG Grid ResizeFeature 原公式）：左固定Σ+右固定Σ ≤ 容器宽 − 50（50 = 中心地板原值），拖拽逐帧判定超限忽略（到上限即停），键盘/双击自适应/面板固定切换同守卫。**同侧后续固定列 sticky 偏移拖拽帧实时跟随**（引擎偏移读静止源滞后到提交；onDragFrame 直写补齐，松手后绑定重渲染回写终值）。
- 表头文字永不换行（AG Grid 同款）：`.pt-th-comp` flex 单行容器（.ag-header-cell-comp-wrapper 同构）+ `.pt-th-label` 单行截断省略号（hidden + ellipsis，.ag-header-cell-text 同款）——列窄容不下时显示 …，wrap 在 AG Grid 是显式 opt-in，默认不做；对齐列经 justify-content 承接（flex 子项不理 text-align）。正文 `.pt-text` 同为单行省略号。
- 表格总宽不变式（AG Grid 模式，2026-10-03 用户定稿）：总宽 = max(容器宽, Σ列宽)，min-width = Σ 托底、width 放开。余量承接者是 **auto 列**——弹性列（页面显式声明，AG Grid flex 列同义）或**合成填充列**（皮肤在滚动区尾/首个右固定列前渲染的无名 auto 列，AG Grid 空白区等价；Vue 渲染、无 DOM 旁路），二者必居其一——fixed 布局对"列宽和 < 表宽"的分配是实现定义行为，缺 auto 列时浏览器按比例摊会把实际列宽摊离声明值、sticky 偏移随之错位。**拖拽只动本列，其他列纹丝不动**：增量/减量先由填充列（或弹性列）余量消化、耗尽才出滚动条（无跳变、右固定列永不脱离容器右缘）。组件绝不悄悄把数据列弹性化（上一版"最右非固定列当吸收列"已废弃——拖别的列它会跟着动，用户否决）。弹性列被拖宽/自适应物化为 px 后全表转全定宽，填充列自动上线；拖弹性列的物化基准 = 表头单元格实宽（`<col>` 无布局盒，rect 恒 0）。**填充列常驻 + 命令式 0/auto**（2026-10-04 首页复现修复，二阶段定稿）：填充格恒在行内（滚动区尾/右固定区前），宽度由 applyTableLayout 命令式切换——弹性列在场（未被拖）时 0px 让位，否则 auto 接管余量；拖唯一弹性列的会话里填充列实时吃余量（被拖列已物化 px），**拖拽全程满宽无空白、其他列纹丝不动、松手前后零跳变**。初版"会话钉宽"（width 钉 Σpx + 尾部空白）已退役。填充 <col> 无 :style 绑定 = 命令式写宽不经重渲染（坑㊿/51 防线）；行内格序换算（双击落点 / 拖拽帧 sticky 直写）恒定计入填充槽位（顺带收口"全定宽+右固定"组合下直写差一格的潜伏错位）；entry 满格线不落在 0 宽填充格（防 1px 双线）。
- 面板（AG Grid Columns Tool Panel 三分区范式，2026-10-08 重构）：固定在左侧 / 未固定 / 固定在右侧三个可见分区，分区边界即固定语义——**拖列跨分区 = 固定切换**（AG Grid 同款一气呵成，替代旧"每行 pin 下拉两击"）、区内拖 = 调序。固定可行性由宿主 `canPin` 谓词（ProTable 的 pinned-width cap）在 onMove 阶段**拖入即拒**，行菜单的固定项同源禁用。**movable:false 才是位置墙**（自身无手柄、区内换位不得挤动它——闭区间检查，跨区插入不改变现有相对序无墙约束）；旧「固定列不可拖」规则随三分区退役（固定列区内可调固定顺序、拖回中分区 = 取消固定）。其余能力：显隐勾选（唯一可见列守卫）+ **全选三态**（尽藏保显示序首个可见列，引擎 `setHiddenColumns` 兜至少一列）+ **搜索**（列 ≥8 才出现，过滤态禁拖）+ **行选项菜单**（上移/下移 = 拖拽的键盘等价通道、固定三项 = 跨区拖的等价通道，entry 形态仅移动项——`pin-enabled` 接线）。拖拽层 = **裸 SortableJS 实例**（vue-draggable-plus 0.6.1 跨容器 v-model 回写缺陷，坑 60）：松手 onEnd 读 DOM 终态重建分区、Vue keyed 重渲染同序零跳动；分区容器住 popover 内容（display-directive:if），装配时机 = 分区容器 ref 回调（外层 onMounted 时容器不存在）、ref 函数按区预生成稳定引用。**模式联动列显隐归模式独占**（2026-10-09，POS 开票 × 面板通道冲突修复）：业务用 columns 增删控制显隐的列（如 POS 开票模式点亮税率/税额）须声明 `hideable: false`——面板勾选通道（columnVisibility 持久化）会压住模式点亮（持久化偏好 > 会话级业务意图的通道打架），且受害落盘由 `loadCols` 的 hideable 读取过滤自动愈合、无需迁移；回归护栏 `pnpm e2e:pos-tax`。**面板行序稳定**（2026-10-09 二次定稿：显隐是视角不动结构）：panelColumns 三分区序——start/end 桶按 pinning 数组序、center 桶按 columnOrder 生效序，**隐藏列插回原位**（旧构造"可见列 + 隐藏列全局追尾"随勾选漂移，用户否决）。**列宽自适应入口与首启基线**（2026-10-09）：行菜单「自动调整列宽」（单列）+ 头部「自适应全部列宽」icon（chevrons-left-right，重置旁）——与双击手柄同一条量宽链（canvas 量"表头+全数据文本"最宽值，钳 [minWidth, 480]，固定区 cap，落盘）；**slot 列只放不收**（文本量不到自绘内容，下限 = 当前渲染宽防裁切）；全部自适应先中心列后固定列两遍（cap 按其他列新宽判定）。**首启自适应基线**（`autoBaseline` prop，display 默认开、demo 显式关）：挂载后数据首非空时对**从未定制过的定宽列**按内容定内存层默认宽（渲染链 = 覆盖值 > 基线 > 定义宽）——不落盘不污染 isAtDefault（刷新随数据形态重算）、弹性列不参与（本来就按余量自适应）、引擎侧兜底跳过有覆盖值列（用户意愿绝对优先）。**量宽前等 webfont 就绪**（2026-10-17）：canvas measureText 在字体未就绪时不报错、静默回退后备字体（Inter 与回退栈数字宽差 ~10%，实测 "2026-10-08" 14px：79.49 → 71.57），把回退量宽固化成首启基线 → 列宽差 8px 档、中段各列整体横移（同码跨跑视觉漂移）；故 `whenFontReady` 先按计算样式字体串显式 load 再等 fonts.ready，异步回调带 disposed 守卫（字体缺失/加载失败 ready 同样 resolve，不挂起）。**重置后基线重建**（2026-10-11）：面板「重置」清覆盖值后立即重算基线（解除首启一次性标志走同一条量宽链）——出厂态 = 基线态而非纯定义宽，否则重置呈现定义宽、刷新又弹回量宽（两种模式，用户复现的 bug）。**重置四维度**（显隐/顺序/固定/**列宽覆盖**）回出厂，isAtDefault 覆盖宽度维度。
- 提交协议：跨区/调序统一走 `layout` 聚合事件（三区 keys 全量），引擎 `applyPanelLayout` **原子应用 order+pinning**（固定列渲染序由 pinning 数组决定，拆两个事件有半状态窗口）；宿主 onPanelLayout 对 pin 变化列复检 cap 兜拖拽中容器收窄的竞态（超限退回 center 尾）。
- 持久化：`butler-entry-table-widths:<key>` / `butler-entry-table-cols:<key>`（**与 EntryTable 同 key 兼容**，老用户列宽无缝继承）；「重置」回到出厂默认（显隐 + 顺序 + 固定 + 列宽覆盖清空，**随后重建首启基线**——出厂态即首启量宽态，与刷新后一致，见首段列宽自适应说明）。

## 10. 样式规格

display（规格对齐 shadcn Table 源码，2026-10-05 实抓映射）：**表格岛（2026-10-05 双形态定稿：display 先行、销售开单随后点名对齐）**——body 层收成 shadcn 官方 data-table 容器定式 `overflow-hidden + rounded-md(8px) + border`，zinc-50 表头带被裁出圆角；嵌套递减 main 14 → 页根 13 → 表格岛 8；th 自绘顶部框线退役（框职责移交岛边框），表头下缘线保留；ListShell 内容区随之补 pb-16（岛不贴卡底）。entry 同收岛但保留开单必备（满格线/激活格描边/34 行密度），外缘让位末列右线与末行底线（末行底线仅当无合计条时归零——有合计条时它是数据与合计的分缝线保留），焊接合计条时岛去底框收上圆角、合计条收底圆角拼合（has-summary）；.doc-table 不动。**末行底线归零（display 恒如此 + entry 无合计条，2026-10-05 用户定稿"下方是岛框"结构规则，naive DataTable cM('last-row') border-bottom:0 同款）**：岛框即末行收尾线，避免贴底态 hairline 与岛框叠成双线带；空白态末行悬空白收笔（naive/AG Grid 同长相）。行高 40px（h-10）、格距 12px（2026-10-05 刻度回归后用户走查"手柄与表头标题太挤"从 shadcn px-2 8px 上调——AG Grid v36 源码同值 16px 参照，表头/数据格必须同值保文本对齐；entry 维持 8 密度不变）、**字号 14px（表头 14px/500，shadcn font-medium——靠行高与底色分层不靠字重）**、行分隔 hairline #f0f0f0、**无竖线（贯彻到固定列边缘与前导列——checkbox 右侧与固定区边界静止态均不画竖线，2026-10-03 用户定稿；entry 保留满格线形态）**、悬停 #f9f9f9、已选行主色浅底、sticky 表头滚动阴影、前导列文字 rgba(0,0,0,0.65)（次级文本档，antd colorTextSecondary / element regular 同款——序号是可读信息非装饰，弱色档 0.45 发灰，2026-10-03 用户走查）。**操作件色阶**（滚动条拇指，2026-10-04 定稿；2026-10-05 手柄退出本 ladder）：rgba(0,0,0,0.25)、悬停 0.40——取 naive-ui 全站滚动条原值（alphaScrollbar），表格滚动条与全站其他滚动条（DocShell/页签/面板）完全一致；手柄刻度不再同阶——回归 AG Grid v36 原值前景 15% 混色（用户点名，实抓 ag-theme-quartz.css 为证）**slot 内容格内裁剪**（`.pt-cell-inner` overflow:hidden）：列窄于内容时内容逃出表格会计入滚动区域——固定列场景多出的幽灵滚动区间使 sticky 越过行缘被钳制、固定列随滚动位移（2026-10-04 复现：60px 列 + 108px 按钮实测位移 48px）；AG Grid 固定容器/antd 固定列同款裁剪，entry 不裁。固定列滚动阴影（naive-ui DataTable 同款架构）：边缘格外挂 36px 阴影条（::after 右伸/::before 左伸、pointer-events none），双独立开关——左阴影 = 滚离左端（is-scroll-start）；右阴影 = 未滚到最右（初始即亮，到最右熄灭）；激活值 inset ±12px 0 8px -12px rgba(0,0,0,.18)（naive light 原值，最浓在固定列边界向滚动区渐隐），未激活无阴影、box-shadow 过渡 .2s。边界态是宽度的**同帧派生**：拖拽逐帧（onLayoutChange 钩子）、宽度提交点、容器+表元素双 ResizeObserver 三路重算，不赌单一通道送达时机。

层叠阶梯（显式声明，禁 DOM 顺序赌运气——渲染序 start 固定列在 DOM 最前，固定表头与普通表头同层会被后渲染的普通表头盖住）：tbody 普通格不定位 < tbody 固定格/前导格 1 < thead 普通格 2 < thead 固定格/前导格 3 < 组件浮层（loading 5）。普通格永远不加 position+z-index（hover 描边走 box-shadow）。entry（开单表单视觉）：行高 34px、格距 8px、满格线（外缘让位岛框）、激活格描边，表格岛同 display；**明细上限内部滚动**（2026-10-05 用户定稿，录入网格最佳实践）：`max-height: calc(100dvh - 380px)`（开单页实测固定件推导：上方 193 + 下方 187）+ min-height 保底 8 数据行（短视口时让位），sticky 表头/表外合计条/固定提交栏三件既有地基，⊕ 插入行 nextTick 后 scrollIntoView 滚入视野（scroll-padding 避让表头），键盘导航靠原生 focus 滚动揭示；序号列基线 56px、按最大位数内容自适应（大数字防溢出，2026-10-05）；悬停行时序号隐身、⊕⊖ 铺满序号列居中现身（opacity 换位零过渡，仅 entry 非固定行；display 形态序号恒显不动）。token 自持 `--pt-*`（teleport 断链自声明，坑㉛ 同款防护）。

## 11. 接入契约

- 宿主三段式骨架：`min-h-0 flex-1` 容器（坑㉟ 整页崩）。
- data 引用稳定性：display 传 vue-query 数据直接可；entry 的 data 变更（splice）会被引擎 data 切片感知（computed 拷贝 + 身份对账）。
- TanStack v9 注意：不要从组件外触碰 `table.store`；受控切片同 tick 连发已有竞态防线但避免故意并发写同一切片。

## 12. e2e 护栏

`pnpm e2e pro-table`（58 用例，自包含 webServer 5720+strictPort，免后端 mock 数据）：entry 组 27（键盘流/候选/校验/列宽持久化/固定行…）+ display 组 31（排序三态/选择跨页保持/remote 外抛/固定列阴影/面板三分区拖入固定/全选尽藏/搜索过滤/位置墙/重置含固定态与列宽/面板行序稳定/菜单单列自适应/头部全部自适应/首启基线 ?bl=1/空态/加载/行双击/填充列/裁剪/缝split/弹性拖拽满宽）。`pnpm e2e entry-table` 已随 EntryTable 退役删除（2026-10-04，其 27 用例早已平移在本文件 entry 组）。
