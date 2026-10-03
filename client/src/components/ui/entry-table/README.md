# EntryTable 开单表格使用文档

> 键入密集型行内编辑表格（销售/采购开单、销售单编辑、盘点录入）。2026-09-18 定稿，独立于 DataTable/AG Grid 的轻封装。
> **2026-10-03 起处于服役冻结态**：继任组件 `components/ui/pro-table`（TanStack Table v9 引擎，display/entry 双形态）
> 已在 product/List 与 sale/Pos 上线验证；本组件继续服务未迁移页（sale/Edit、Stocktake、purchase/Confirm、老演示页），
> 行为冻结不再加新特性，新页面一律用 ProTable。
> 演示页：`/dev/entry-table`（URL 直达，`?real=1` 走真实商品接口需登录）。生产样例：`pages/sale/Edit.vue`。

---

## 1. 什么时候用 / 不用

| 场景 | 用什么 |
|---|---|
| 开单明细、单据编辑、盘点录入等**以打字为主**的行内编辑表格（新页面） | **ProTable** `mode="entry"` |
| 查询/列表展示（服务端分页、排序、筛选、行点击下钻）（新页面） | **ProTable**（display，默认形态） |
| 已迁移页之外的存量页（sale/Edit、Stocktake、purchase/Confirm） | EntryTable（服役冻结） |
| 打印视图（送货单等，精确分页） | 原生 `<table>` + 打印 CSS |

ProTable 的 canonical 文档 = `client/src/components/ui/pro-table/README.md`。

数据量按 50~100 行设计，**没有虚拟滚动**，也不需要。

## 2. 心智模型（先读这段，三条铁律）

**组件只表达意图，数据完全归消费方。** 行数组（rows）由页面持有，组件经 `v-model` 原位改单元格值；增删行、换算、合计、提交全部由消费方负责。

1. **严禁不可变替换行对象**。行对象身份 = 组件激活格/编辑态的归属依据，替换（map/spread 重建）即打断正在进行的编辑、丢焦点。
2. **组件不直接增删数据**。行内 ⊕⊖ 和行尾 Enter 只 emit `insert-row(index)` / `delete-row(index)`，消费方在事件里 splice；同步 splice 后组件自动把焦点接到新行首个可编辑格。
3. **组件存原始输入文本**。decimal 列的输入期净化与退出激活归一由组件处理（规则与 MoneyInput 同源，`utils/money-input.ts`）；数字/金额换算、行金额、合计预览都由消费方计算（见 9.4：金额走 `utils/money` 的 canonical 文本）。

```
页面（持有 rows: ref<PosLine[]>、列定义、suggest 适配器）
  │ rows / columns / totals
  ▼
EntryTable ── 原位写 row[key]（v-model）
  ├── emit insert-row/delete-row → 页面 splice
  ├── emit column-width-change / column-visibility-change / column-order-change / active-cell-change
  └── expose focusCell(row, key)（校验失败定位等）
```

## 3. 最小示例

```vue
<script setup lang="ts">
import EntryTable from '@/components/ui/entry-table/EntryTable.vue';
import type { EntryColumn, EntryRow } from '@/components/ui/entry-table';

interface Row extends EntryRow {
  name: string;
  qty: string | null;
  remark: string;
}
const rows = ref<Row[]>([{ name: '', qty: null, remark: '' }]);

const columns: EntryColumn[] = [
  { key: 'name', label: '名称', placeholder: '输入名称' },
  { key: 'qty', label: '数量', width: 100, align: 'right', inputMode: 'decimal' },
  { key: 'remark', label: '备注' }, // 不设 width = 弹性列（见 7.1）
];

// 组件只发意图，落地在这里（必须同步 splice）
function insertRow(index: number) { rows.value.splice(index, 0, { name: '', qty: null, remark: '' }); }
function removeRow(index: number) { rows.value.splice(index, 1); }
</script>

<template>
  <!-- 宿主布局契约见第 15 节：EntryTable 必须拿到确定高度与宽度 -->
  <div class="flex h-full w-full flex-col">
    <div class="min-h-[340px] flex-1">
      <entry-table
        caption="明细"
        persistence-key="my-page"
        :columns="columns"
        :rows="rows"
        @insert-row="insertRow"
        @delete-row="removeRow"
      />
    </div>
  </div>
</template>
```

## 4. Props

| Prop | 类型 | 默认 | 说明 |
|---|---|---|---|
| `columns` | `EntryColumn[]` | 必传 | 列定义（见第 7 节）。变化后组件自动重算（列宽/显隐配置按 key 对齐） |
| `rows` | `Row extends EntryRow[]` | 必传 | 行数组，**消费方持有**，组件原位改值。泛型 `Row` 由数组类型推导 |
| `caption` | `string` | `'明细'` | 表格标题，仅供读屏（sr-only） |
| `persistence-key` | `string` | — | 列宽/列配置的持久化键。不传则只在本次挂载内有效（见第 14 节） |
| `totals` | `EntryTotalSegment[]` | — | 合计条：**有序段数组** `{ label, value }`（value 为消费方已格式化文本），表外固定从左到右分段展示，与列解耦（见第 10 节）；数值计算与格式化归消费方 |
| `totals-label` | `string` | `'合计'` | 合计条首格标签 |
| `totals-note` | `string` | — | 合计条尾部弱化备注（如"以出库后为准"的本地预览免责） |
| `show-column-settings` | `boolean` | `true` | 序号列表头的「配置展示列」入口（显隐 + 拖拽排序面板），关闭回退显示 `#` |
| `cell-errors` | `Record<string, string>` | — | 校验失败标记：key = `${行下标}:${列key}`、value = 悬停 title 的错误信息（空串仅描边）。红描边压过悬停/激活态（错误态 > 交互态）；**格子收到有效输入即撤下**、整行被 Ctrl+D 抄入即全清该行、行增删（长度变化）全清（下标锚定防错位）、每次保存失败传**新对象**重标、成功传空对象 |
| `fixed-rows` | `boolean` | `false` | 固定行文档（盘点快照这类**行由外部定义**的单据）：隐藏行内 ⊕⊖、Ctrl+D 禁抄（把别的行数抄进本行是误操作高发路径）、末行末格 Enter/Tab 不请求插行——行集合不可变，键盘流只在既有行间推进（首/末格即边界）。生产样例：`pages/inventory/StocktakeItemsTable.vue` |

## 5. 事件

| 事件 | 负载 | 说明 |
|---|---|---|
| `insert-row` | `(index: number)` | 请求在 index 处插一行（行内 ⊕ = 当前行下方；末行末格 Enter/Tab = `rows.length`）。**消费方同步 splice 后组件自动聚焦新行首个可编辑格**；异步插入的场景由消费方自行 `focusCell` |
| `delete-row` | `(index: number)` | 请求删除某行（行内 ⊖）。被删行若在编辑中，激活格按行对象身份自动失效，不会把值写进错位的行 |
| `copy-row-above` | `(index: number)` | **Ctrl+D** 复制上一行：请求把上一行（index - 1）复制进 index 行。**组件已守卫**：index > 0 且该行所有可见列原值为空**或等于列 `emptyDefault` 回退基线**（基线不算录入——空行常以折扣率 100 之类初始化）——覆盖已有录入一律拒绝。抄哪些字段归消费方：行内非列状态（productId 等）与行唯一键（key 等）由消费方克隆时取舍。**抄入即同步撤下该行的校验失败标记**（整行被抄 = 旧标记失效——抄入不走单格 input，撤下通道监听不到） |
| `active-cell-change` | `{ row, key } \| null` | 激活格变化；null = 离开表格 |
| `column-width-change` | `{ key, width: number \| null }` | 拖拽提交或双击重置；`width: null` = 已重置回列定义宽度 |
| `column-visibility-change` | `hiddenKeys: string[]` | 面板勾选/重置后的隐藏列 key 数组 |
| `column-order-change` | `keys: string[]` | 面板拖拽/重置后的完整列 key 顺序（**含隐藏列**） |

删行反馈按 frontend.md 约定走 `toastUndo`（撤销）不弹确认框；删空后补一行空白由消费方负责（组件**没有 minRows/补位行**，初始行数也由页面自定）。

## 6. Expose

| 方法 | 签名 | 说明 |
|---|---|---|
| `focusCell` | `(row: number, key: string) => void` | 编程式激活某格（聚焦 + 全选）。行不存在、key 不存在或该格**硬锁**时静默 no-op；搜索入口格（锁定 + suggest）可以激活 |

典型用法：保存返回 `VALIDATION_FAILED` 时按 `details` 的 `items.N.field` 定位首个非法格。**注意 `filled` 过滤后的下标 ≠ 行下标**，要回查原数组取真实行号（见 `Pos.vue` 的 onError）。

## 7. 列定义 `EntryColumn`

```ts
interface EntryColumn {
  key: string;          // 对应行对象的属性名
  label: string;        // 表头文案
  width?: number | string;         // px 数字或原样字符串（'15%'）；不给 = 弹性列
  align?: 'left' | 'center' | 'right'; // 默认左
  editable?: boolean;   // 默认 true；false = 纯展示列（配 format）
  slot?: string;        // 自定义插槽名（优先于编辑/展示；静态列，见 7.2）
  lockedWhen?: (row) => boolean;   // 行级动态锁（见 7.3）
  placeholder?: string; // 空格悬停提示 + 输入框 placeholder
  inputMode?: 'text' | 'decimal' | 'numeric'; // decimal 金额规则列标记（数量/金额用 'decimal'；触屏附带弹数字键盘，桌面惰性——组件桌面专用）
  minimalDecimal?: boolean; // decimal 归一出口：最简十进制（数量/折扣率），默认 canonical 固定位（金额）
  emptyDefault?: string;    // 显式删空的离格落值（业务基线：数量 '1'/单价 '0'/折扣率 '100'）
  min?: number;             // decimal 语义值域下限：退出激活归一时钳制（先舍入后钳制，税率 0/折扣率 0.01）；
  max?: number;             // 上限（税率/折扣率 100）。落格即见生效值——显示/预览/落库恒等；未声明仅位宽钳制
  warnZero?: boolean;       // 零值警示：0 可疑的 decimal 列（单价/折后单价/数量）浏览态 0 染红（确认提示，红字与校验红描边两通道）
  warnBelow?: (row) => string | null; // 低于下限警示（2026-09-24）：谓词返回文案即染红（与零值同通道）+ 悬停 title；null 不警示
  weakWhen?: (row) => boolean; // 弱色降噪（2026-09-29）：谓词为真时浏览态文本降为弱色（--et-text-weak）——"有值但无业务含义"的降档（满折扣 100%、免税 0%、免税行税额 0.00）；值驱动即改即消、红字警示优先（warnZero/warnBelow）。与"空行留白"（消费方 format 返回 ''，行生效才显示）分工：留白 = 没数据，弱色 = 有值但无含义
  suggest?: EntrySuggest;          // 候选补全（见第 11 节），仅可编辑列有效
  onChange?: (row, index) => void; // 本格输入触发的行内联动（见 7.4）
  format?: (row) => string;        // 非编辑态展示格式化
  minWidth?: number;    // 拖宽下限，默认 60
  resizable?: boolean;  // 默认 true；false 关闭拖拽手柄
  hideable?: boolean;   // 默认 true；false = 面板中恒显不可勾掉（关键业务列如名称/数量）
  defaultHidden?: boolean; // 默认收起（首启与「重置」的展示集；hideable:false 时无效）
  movable?: boolean;    // 默认 true；false = 位置墙（面板不可拖、其他列不得跨过它）
}
```

### 7.1 width 与弹性列——**务必留一列不定宽**

- 未设 `width` 的列均分剩余空间（`table-layout: fixed`），宽屏余量与拖拽增量都由它吸收。
- 全部定宽时表格总宽跟随列宽之和（横向滚动消化），拖拽不会再被浏览器按比例回弹。
- 表格 `min-width` = 序号列 56 + Σ各列定义宽（弹性/百分比列按 60px 下限计）——固定列合计超出容器时靠它撑出横向滚动条。**min-width 只引用声明值，禁止引用渲染宽**（正反馈固化，坑㉚）。

### 7.2 editable:false 与 slot 列（静态列）

静态列（`editable: false` 或有 `slot`）不可激活、无悬停描边、**不进跳格链**，配合 `format` 做换算展示列（折后单价、金额）。插槽列完全交给消费方渲染（`<template #插槽名="{ row, index }">`）。
**商品搜索格不要用 slot 列**——slot 不在跳格链内，键盘流会断（用 suggest 列，见第 11 节）。

### 7.3 lockedWhen 行级动态锁（绑定行锁身份，散客行全放开）

`lockedWhen(row)` 为真的行上，该格分两档：

- **硬锁**（无 suggest 的格）：点击不激活、不进跳格链；文字颜色与其他格一致（不灰显），不可编辑靠交互表达。用于编码/规格/单位这类由档案带出的身份字段。
- **重搜入口**（有 suggest 的格，如商品名称）：仍可激活输入搜索，但输入是暂态——激活瞬间快照原值（`restoreValue`），**离开未选中即回填快照**；选中候选经 onPick 换格，快照自然丢弃。这就是"点已绑定行的名称格换商品"。

开单惯例：`lockedWhen: (row) => row.productId != null`。跳格链按行动态计算（`navColumnsOf(row)`）——绑定行与散客自定义行的链不同；跨行跳格时落点取"下一行"的链首。

### 7.4 onChange 行内联动

每次输入触发（回调时 `row` 已写入新值），IME 组合中不触发（compositionend 后浏览器会补发一次 input，最终值必触发一次）。用于"单价/折扣率 → 折后单价重算"这类行内联动。
**勿在 onChange 里改写本格自身值**（与正在进行的输入打架）；钳制/归一放到提交前（如 `normRate` 钳 0.01–100）。

## 8. 键盘与编辑态

| 操作 | 行为 |
|---|---|
| 点击可编辑格 | 原位 span → input（无边框，主色描边），聚焦并全选。悬停描边与空格 placeholder 是纯 CSS，不切元素 |
| `Enter` / `Tab` | 跳本行下一可编辑格（跳格链 = 可见列顺序 ∖ 静态列 ∖ 该行锁定格）；行尾 → 下一行链首；末行末格 → 请求在末尾插入一行续写（`fixed-rows` 下不续行——末格即边界） |
| `Shift+Tab` | 反向跳格：本行上一可编辑格；行首 → 上一行链尾（按上一行自己的链，锁定差异安全）；第 0 行行首无操作（不 wrap 不续行）；**候选开着时同样选中高亮项但方向反转**——选中后反向跳、`pickJumpTo` 不生效（修饰键只反转方向、不改变接受语义，拒绝走 Esc） |
| `↑` / `↓` | 跨行同列导航（单行 input 内本无光标上下移语义，腾用）：目标行该列锁定则沿方向跳过找最近可跳行；边界无操作、不续行；**候选开着或搜索在途（防抖未发/请求未回）时让给候选，不导航** |
| `←` / `→` | 同行相邻格导航，一句话语义"**向外走离开格子，向内走移动光标**"：有选区（含激活即全选的默认态）→ 跳格；无选区且光标在对应边界 → 跳格；中间不劫持（改文本中间字符靠原生光标移动）；行首行尾无操作（方向键=导航边界即停）；候选开着或搜索在途时归原生光标（编辑搜索词）——**openOnActivate 的常驻面板层例外**：←→ 维持跳格语义（全选/边界判定照常接管），否则落格即弹的列跳格永久失效（2026-09-24 修，isSuggestEditing） |
| `Ctrl+D` | 复制上一行：当前行为空行（所有可见列原值为空或等于列 `emptyDefault` 基线）时把上一行整行抄入，光标保持在原格——改完差异字段继续录；非空行/第 0 行无操作（`fixed-rows` 下禁用——见 §9）。字段克隆在消费方（`copy-row-above` 事件）；抄入即清该行校验标记 |
| `Ctrl`/`Alt`/`Meta` + 任意键 | 一律不劫持，归原生/浏览器（Ctrl+A 全选、Alt+← 历史导航、Win+方向贴靠）；`Shift` 例外（Shift+Tab 反向跳格、←→ 的选区判定本就依赖 Shift 语义），`Ctrl+D` 例外（复制上一行，编辑态内是录单快捷键） |
| `Esc` | 候选列表开着先关列表；再按才退出编辑态（搜索入口格回填快照原值） |
| 失焦（点表格外空白） | 退出编辑态，回归原样 |
| 失焦（切浏览器标签/窗口/最小化） | **不退出编辑态、候选下拉保活**；回标签页时 Chromium 自动还原焦点（不重跑全选） |
| 输入法组合中 | 不跳格、不搜索、不触发 onChange——中文输商品名不会中途串格 |
| 当前激活行 | 品牌浅蓝底（`--et-row-active-bg`，接 `--color-primary-bg`）作宽表行级锚点——横向扫视不丢行；蓝=正在作业的行（焦点语义），激活格自身恒白底；悬停不作用于激活行（持续态 > 瞬态，2026-09-22 互换旧值——旧序灰激活行+蓝悬停层级倒挂） |
| 当前激活列表头 | **无视觉**（2026-09-28 移除底缘 2px 主色指示条，用户要求——列位置感知由激活行浅蓝底 + 激活格白底描边承担）；`is-col-active` 类保留为**纯状态标记**（e2e 的 activeHeader 靠它定位活跃列，~40 处断言） |
| 悬停硬锁定格 | `not-allowed` 光标 + title「由档案带出，不可编辑」（可发现性靠悬停，「不灰显」决策不变） |

## 9. 行增删

- 组件**没有 minRows、没有补位行**：初始行数由持有 rows 的页面自定（演示页 `INITIAL_ROWS` 常量；Pos 初始 8 行 = use-sale-lines 的 `INITIAL_ROWS`，清空/保存成功复位同此）。
- **固定行文档（`fixed-rows`）**：本节全部行为关闭——无 ⊕⊖、无续行、无 Ctrl+D；行集合由外部定义（盘点快照），组件只管在既有行间编辑。
- 行内 ⊕（主色）= 当前行**下方**插入；⊖（危险色）= 删除本行。悬停行时序号让位给按钮，平时零噪音。
- 删行不弹确认：空行直接删，有内容的行走 `toastUndo`（5 秒撤销、原位插回）；删空后补一行空白。参考实现见演示页 `deleteRow`。
- 消费方 splice 后**不要自己管焦点**：同步 splice 时组件按"行数变多/变少 + 新行链首"自动接管；只有异步插入才需要手动 `focusCell`。

## 10. 合计条（表外固定，与列解耦）

```ts
const totals = computed(() => [
  { label: '数量', value: String(totalQty.value) },   // 数量不带 ¥
  { label: '金额', value: money(totalAmount.value) },
  { label: '税额', value: money(totalTax.value) },
]);
```

- **设计判断（2026-09-28，取代列对齐 tfoot）**：数量/金额/税额是**单据级汇总**（"这张单总共多少"），不是**列级汇总**（"这一列加总多少"）——列级才该跟着列走（AG Grid pinnedBottom 场景），单据级放表外固定条，列序/显隐/横向滚动天然与它无关；滚动区只滚明细，合计条恒在底部（root flex 列布局，wrap `flex:1 min-height:0`、合计条 `flex-none`）。
- `totals` 为**有序段数组**从左到右分段展示（label 弱 0.6 黑 + value 15px/600 tabular-nums）；36px 行高（`--et-totals-h` 单源）保持"底部视觉锚点"强度（行业惯例——金蝶/管家婆均强化合计）。
- `totals-note` 尾部弱化备注：合计是**本地预览**、落库以服务端为准的免责（Pos 传"以出库后为准"）。
- 边框左/右/下与表格外框（顶线在 th、右/底在 td、左线由冻结序号列自持）闭环成整框；**不画顶线**——与滚动区的分隔由底色差承担（旧 box-shadow 顶线技巧与 `scroll-padding-bottom` 避让随 tfoot 一并退役）。
- 单据级金额（优惠/应收/实收）**不进合计条**，归结算区（表格外）。
- 取舍备忘：失去"数值正对列逐列核对"的对位感——数值列仅三个且各带标签，对位价值低于列配置自由化后的稳定性。

## 11. 候选补全 suggest

列定义 `suggest` 是业务无关的通用能力：表格管下拉定位、键盘、防抖、竞态；**搜什么/怎么画/填什么**由消费方提供。任何可编辑列都可挂。

### 11.1 EntrySuggest 配置

```ts
const suggest = defineSuggest<ProductDto>({
  search: async (keyword, row, index) => Item[],  // 必填。返回候选数组（同步/异步）
  columns?: EntrySuggestColumn<Item>[],  // 给了 = 表格形式下拉（推荐）；不给 = 列表形式
  render?: (item) => VNodeChild,         // 列表形式的行渲染；默认 String(item)
  itemKey?: (item) => string | number,   // 列表 diff 的稳定 key，默认下标
  onPick: (item, row, index) => void,    // 必填。把候选写进行对象
  pickJumpTo?: string,                   // 选中后焦点落点列 key；缺省 = 下一可编辑格
  minLength?: number,    // 触发搜索的最少字数，默认 1
  debounce?: number,     // 防抖毫秒，默认 200
  width?: number,        // 下拉宽度，默认 360；实际取 max(单元格宽, 配置宽)
  emptyText?: string,    // 无匹配文案，默认 '无匹配'
  openOnActivate?: boolean, // 激活即展开（默认 false）：落格（含键盘跳格）且格值 ≥ minLength
                           // 即展开——决策格专用（开单单价格），搜索格勿开（见 11.3）
  noInitialHighlight?: boolean, // 结果到达不预选首项（默认 false）：层开时 Enter/Tab = 跳过
                               // （不采用任何候选），↓ 从首项起导航——参考面板形态，见 11.3
});
```

`defineSuggest<Item>()` 只做类型推导（列定义里存的是擦除后的 `EntrySuggest`），写 search/onPick 时有完整 Item 提示。

### 11.2 表格形式下拉（columns）

```ts
{ key: 'name', title: '商品', secondary: (p) => p.spec },       // 两行主列：主行名称 + 副行规格
{ key: 'code', title: '编码', width: 90 },                       // key 直取纯文本，自动命中高亮
{ key: 'salePrice', title: '销售价', width: 84, align: 'right',
  render: (p) => money(p.salePrice) },                           // render 列消费方自理
```

- 带 `<colgroup>` 的 mini 表格，表头在列表内吸顶（骨架与主表同纪律，2026-09-22 修复表头缝隙/高亮行被盖：`separate` 边框 + 表头 1px 底线、滚动容器零纵向 padding——sticky 表头下 padding 顶带是"天窗"、`scroll-padding-top: var(--et-sg-th-h)` 让 ↑↓ 高亮滚入时避让吸顶表头；表头高单源 SG_TH_H → CSS `--et-sg-th-h` 内联绑定，use-suggest 高度估算同源）；`width` 数字按 px、不给则均分剩余。
- **`secondary` 两行主列**：固定行高 52px（`--et-sg-stack-h` = SG_STACKED_ROW_H 单源，主行 22 + 副行 20、余量垂直居中），主行/副行各自单行省略、同为 14px 主文字色常规字重（规格是区分性主键，平权展示）；td 的 `title` 兜底全文 `主行\n副行`。任一列声明 secondary，下拉最大高放宽到 360（约 6 条），否则 250（约 6 条）。排版校准（2026-09-22）：层字号 13→14 对齐主表正文、表头 30→34 对齐主表表头（修头行比 0.625 的薄条观感）、行高 32/48→34/52、最大高 240/330→250/360——候选含决策数字且与主表同视野叠加，可读性优先于密度；行高参数全部 TS 常量单源（--et-sg-row-h / --et-sg-stack-h / --et-sg-th-h 内联绑定）。
- **命中词高亮**：`key` 直取的纯文本列自动做（空白分词 AND、大小写不敏感、`.sg-hl` 主色加粗不铺底）；**`render` 列一律自理（不高亮、不 title）——数字列务必走 render**，否则搜 "00" 会把 120.00 里的 00 染色。

### 11.3 键盘与竞态（组件内建）

- **出现时机**：打字触发（防抖）为主；**鼠标点击非空 suggest 格 = 立即搜索重开**（滚动/Esc 关闭后回来、换商品重搜入口点入即见当前商品候选）——点击是"我要看"的明确手势，不走防抖；键盘落格（跳格/↑↓）不弹（移动 ≠ 查看，跨行浏览不该每格弹幕）；空格点击不弹。列表开着时点击格内是编辑手势（定位光标），不做开关切换——关闭走 Esc/失焦/滚动。**`openOnActivate` 例外（2026-09-24，决策格专用）**：配置后键盘落格也弹（格值 ≥ minLength）——落到该格就是要用（开单单价格：价格参考不请自来），搜索格勿开（跳格路过弹空候选是倒退）；点击展开由激活 watch 同一分支兜住不双发，空值仍不弹（空行/自定义行天然过滤）。**`noInitialHighlight` 配套（参考面板形态）**：结果到达不预选——层开时 Enter/Tab 是跳过（关层+前进，不采用任何候选；防抖/在途回车到达后同样不选首条），↓ 从首项起、↑ 从末项起导航，打字层保持（无预选让层开着也安全）；搜索格勿开——"回车选首条"是搜索核心流（坑⑭）。**参考面板范式（search 无视关键词）**：候选不随打字过滤、始终同一组参考值（开单单价格四档、税率格法定档位）——落格带入的现值与用户打字无需区分，选用永远显式伸手。
- `↑`/`↓` 换高亮（高亮项自动滚入可视区）；`Enter`/`Tab` 选中高亮项并跳 `pickJumpTo` 指定格，`Shift+Tab` 同样选中但**方向反转**（跳上一可编辑格、`pickJumpTo` 不生效——修饰键只反转方向不改变接受语义，拒绝走 Esc）；悬停换高亮、点选即选中（`mousedown.prevent` 保住输入框焦点）。
- 高亮项视觉 = 浅蓝底 + 左缘 3px 主色竖条 + 文字加深一档（键盘流「回车会选中哪条」的确认感，两行/列表形态同款）；加载态带 spinner、提示层预留 68px 高度（结果到达的跳动从 34→结果高收敛为 68→结果高）；空态默认文案「无匹配，回车跳下一格」兼教键盘流。
- 回车时**防抖未到** → 立即搜并"到达即选首条"；**请求在途** → 到达即选首条；旧响应按序号丢弃；焦点已离开发起格的响应丢弃。
- 无匹配时 Enter 走普通跳格，不卡流程——**含在途按键**：结果到达无匹配即按原方向转普通跳格（Shift+Tab 反向），按键不会落空。`pickJumpTo` 配错 key 或指向静态列 → 回落"下一可编辑格"，误配置优雅降级。
- **渲染上限 100 条**（use-suggest 保险丝 `SG_MAX_ITEMS`）：结果超过即截断 + 尾部提示「已显示前 N 条，继续输入缩小范围」——候选场景本质是搜索过滤，截断优于虚拟化（fixed 浮层 + sticky 表头 + 34/52 混排行高做窗口化复杂度不成比例）；键盘导航、回车选中与展示三者天然一致（都只见前 100 条）。

### 11.4 下拉定位与尺寸

下拉是 **Teleport 到 body 的 fixed 层**（2026-09-22 定稿，取代「wrap 内绝对定位层」）：坐标 = 锚定格的视口 rect（无容器换算），不受 wrap 的 overflow 裁剪与高度钳制，可越出表格盖表外内容——少行页面级宿主（POS）下旧架构被钳进表格盒只剩一条缝盖住锚行，是本次换架构的根因（坑㊵）。

**视口滚动即关闭**：fixed 层不在滚动内容里，capture 监听 window scroll → 直接关闭候选（状态全清，在途响应按竞态序号丢弃；输入框文本保留，打任意字符防抖后即重开）。层内滚动（↑↓ 高亮的 scrollIntoView 滚的是层自身 overflow 容器）必须排除，否则每次方向键层都关掉。关闭取代了两个更早的方案：JS 追赶重定位（2026-09-21 实测否决的「合成线程先滚、JS 后追」滞后）与「隐藏 + 停止 150ms 复现」（会在用户停手后把他刚要去看的内容重新盖住——POS 里层正盖在结算区上方；滚动是"注意力离开搜索任务"的强信号，关闭即跟随）。

**纵向「锚格正下方优先 + 比较制上翻」**（2026-09-22 三次修订定稿）：盖住下方/上方的行、合计、表外内容（结算卡）都是接受的标准下拉语义，选完即回；**唯一不可覆盖物是锚格本身**（正在打字的格恒完整可见——这正是 fixed 出表格的目的）。五段判定：① 下方放得下完整候选高 → 下方完整展开（combobox 自然方向，绝大多数场景）；② 下方放不下完整、且上方显著更宽（≥ 最低可视高 且 ≥ 下方 + `FLIP_BIAS_ROWS`=2 行高——上方至少多看得见 2 条才值得让眼睛反向）→ 上翻（层底贴锚格顶留 4px 缝，救"下方挤成两三行缝、上方完整 6 条"的形态）；③ 下方 ≥ 最低可视高 → 下方钳高 + 层内滚动（两侧接近时保住自然方向）；④ 下方连最低可视高都放不下、上方可以 → 上翻；⑤ 两侧都极矮 → 整层放空间大的一侧，绝不骑在锚格上。

宽度 = max(单元格宽， 配置宽) 钳进视口、左缘对齐锚格；z-index 2000（body 层级，与 naive 弹层同档）；--et-* token 在层内自声明（teleport 断链，坑㉛，ColumnSettingsPanel 同款配方）。

### 11.5 领域适配器：productSuggest（销售/采购直接用）

`components/domain/product-suggest.ts` 的 `productSuggest({ price: 'salePrice' | 'purchasePrice' })`：走 productList（仅启用商品、服务端分词 AND），下拉列 = 编码 | 商品（名称+规格副行）| 品牌 | 单位 | 销售价 | 进货价 | 库存；**进货价列按 `product.cost` 权限整列显隐**（适配器内部判定，故必须在组件 setup 内调用）。选中写 `productId/code/brand/name/spec/unit/price` 并**数量默认 1**（仅空时填入），`pickJumpTo: 'qty'`。页面把它挂到商品名称列，再用 `onPick` 外包一层补充单据语义（如 Pos 的 `onPicked`：档案价 → 折扣基准、末行选品追加新空行）。

## 12. 列宽拖拽

- 表头右缘 8px 手柄（Pointer Events + `setPointerCapture`，鼠标/触屏统一）；拖拽期间 rAF 合帧**直写 `<col>`**（原生重排，tbody 零 DOM 变动、不进 Vue 状态），松手才提交覆盖值并持久化。
- 覆盖值优先于列定义 width；增量由弹性列吸收（所以**留一列不定宽**）。`minWidth` 按列钳制（默认 60）；`resizable: false` 按列关闭。
- 双击手柄 = 重置回列定义宽度（外抛 `width: null`）；单击未拖动不落覆盖值。
- 隐藏列的覆盖值保留，重新显示原样恢复。

## 13. 列配置面板（显隐 + 排序）

序号列表头居中 ⚡ 图标弹出面板：

- **显隐**：勾选即时生效；至少保留一列（末列 checkbox 禁用）；`hideable: false` 恒显（列出但禁勾）；`defaultHidden` 列默认收起。隐藏只是视图过滤——行数据、合计、宽度覆盖值都不受影响。
- **排序**：手柄拖拽（vue-draggable-plus/SortableJS），拖拽中 DOM 预览、松手才提交一次重排。`movable: false` 的列是**位置墙**：自身不可拖，其他列也不得跨过它（分段重排）——用它保护录入主链（Enter 跳格链 = 可见列顺序）。
- 「重置」按钮恢复默认集（defaultHidden + 定义顺序），处于默认态时禁用（`isAtDefault`）。

## 14. 持久化

配了 `persistenceKey` 才落 localStorage，两个独立 key（改列定义后按 key 净化，已删列残留自动清理）：

| Key | 格式 | 内容 |
|---|---|---|
| `butler-entry-table-widths:<key>` | `{ [列key]: px }` | 拖拽覆盖宽度（只收正数，损坏按空处理） |
| `butler-entry-table-cols:<key>` | `{ order, hidden }` | 列顺序（含隐藏列）+ 隐藏集（残留旧纯数组格式按从未定制处理，回默认集） |

非法态自净：恒显列不进 hidden、"可藏列全被藏"按无隐藏处理；未排过序的新列按定义顺序追加在后。未配 `persistenceKey` 的实例走内存，仅本次挂载有效。

## 15. 布局契约（宿主必须提供的，违反即"页面崩了"——坑㉟/㉚）

EntryTable 根是 `width:100%; height:100%`，滚动容器 `overflow:auto + contain: inline-size`。它对宿主有两条隐式要求：

1. **一条到挂载点的确定高度链**：MainLayout 的 `<main>` 是定高 row-flex，页根必须自带契约，否则被 stretch 拉满、兄弟节点（结算卡）被 overflow-hidden 裁掉。
2. **显式宽度来源（w-full）**：contain 后组件不再自发撑开，没宽度就收缩。

**开单页三段式骨架（定稿）：**

```html
<div class="flex h-full w-full flex-col overflow-y-auto">  <!-- 页根；上限宽另加 max-w-[1180px] -->
  单据头/标题   → flex-none
  表格区        → min-h-[340px] flex-1   <!-- 表格内部滚动；340≈8 行小屏兜底，不足时页根整体滚动 -->
  结算栏        → flex-none              <!-- 优惠/应收/实收/保存，永不出视口 -->
</div>
```

不做整页滚动（结算栏不得被推出屏幕）；正常屏幕 `overflow-y-auto` 永不触发，小屏兜底。

> **页面级滚动宿主**：把 EntryTable 放进 n-scrollbar 等页面级滚动容器（POS 经 DocShell 的形态——height:100% 链断、wrap 随内容膨胀）时，候选层是 body 下的 fixed 浮层（§11.4），天然不受 wrap 裁剪、锚格正下方展开。但三段式内滚仍是**推荐形态**（结算栏常驻视口 + 续行不跳页）。

## 16. 主题与样式

- 行高/内边距/配色收口为 `--et-*` 变量，声明在 `.entry-table-root`：`--et-row-h: 34px`、`--et-border`、`--et-primary`/`--et-error`/`--et-highlight-bg`（接全局 token `--color-primary`/`--color-error`/`--color-primary-bg`，改品牌色两处同步）、`--et-error-text`（零值文本红，比描边红深一档——红字会落在激活行浅蓝底上，要过文本 AA 4.5）、`--et-row-hover`（行悬停中性灰 `#f5f5f5`，瞬态「路过」）、`--et-row-active-bg`（激活行焦点浅蓝，接 `--color-primary-bg`）、`--et-th-bg`、`--et-text(-weak)`、`--et-scroll-thumb(-hover)`（主表格与候选下拉滚动条共用配方：8px 细条圆角、hover 显色、透明轨道，2026-09-22）。行状态色按语义分色（2026-09-22 互换旧值——旧序蓝悬停+灰激活行层级倒挂，瞬态信号强于持续焦点）：蓝=焦点/选中（激活行、候选键盘高亮、面板落位指示），灰=路过（行悬停），强度阶梯 悬停灰 < 激活蓝 < 激活格白底+2px 描边；悬停经 `:not(.is-row-active)` 不作用于激活行。`--et-idx-w` 单源于 EntryTable.vue 的 `IDX_COL_WIDTH` 常量（根元素内联绑定，2026-09-29 抽内核时随装配留本体）。**teleport 到 body 的浮层**——列配置面板（table-kernel 的 ColumnSettingsPanel）变量自持 `--tk-*`（trigger 与弹层内容两处兜齐声明，坑㉛ 同款断链防护，与皮肤 token 解耦）；候选下拉层（EntrySuggestLayer）不在根子树内，用到的 `--et-*` 变量在组件内另行声明（两处同步改）。
- 主表格滚动条为原生样式化（细条圆角、hover 显色，Firefox 走标准属性降级）；吸顶表头/序号列左冻结两段 sticky，`scroll-padding` 避让（合计条在滚动区外，无需避让）。
- 样式都是 scoped；对 naive 渲染的 DOM（面板里的 n-scrollbar 等）写样式必须走 attrs 内联或声明式 props（坑?）。
- 无障碍：`caption`（sr-only）、输入框 `aria-label`=列名、suggest 格 `aria-autocomplete/aria-expanded`、下拉 `role=listbox/option`。

## 17. 单元格值类型注意

- 组件按**字符串**存输入（`v-model` 在原生 input 上）；行对象初始值允许 number（如 `discountRate: 100`，展示即 "100"），用户一旦改写就变 string——**消费方提交前自行归一**（`Number()`/`normRate`/`cmpMoney`，勿文本直接比较）。
- 金额/数量 canonical 文本规范见 9.4：输入展示走 `utils/money`，落库以服务端为准。

## 18. 自动化测试注意（IAB，坑㉒）

内嵌浏览器对 EntryTable 单元格的 Playwright locator `click` 会 3s 超时——用 `evaluate` 在页面内派发事件：

```js
td.dispatchEvent(new MouseEvent('click', { bubbles: true }));      // 激活（input 是 Vue 异步渲染，等一拍再取）
input.value = '关键词'; input.dispatchEvent(new Event('input', { bubbles: true }));  // 触发搜索
input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));  // 选中
```

后台标签的 setTimeout 被节流到 ≥1s：防抖/模拟延迟后的断言多等一拍或以 DOM 出现为准；表格形式下拉的行选择器是 `.entry-suggest-table tr`，列表形式才是 `.entry-suggest-item`。演示页不发请求，可在 localStorage 写占位 `butler-auth` 免登录走查。

## 19. 演示页与性能基准

- `/dev/entry-table`：静态样本数据（含超长名称/规格、同名不同规格）+ 150ms 模拟延迟覆盖竞态。
- `?real=1`：商品候选走真实接口（需登录）；`?rows=N`：预填 N 行。
- `window.__entryBench`：`renderMs(n)` / `clickMs(rowIdx)` 等渲染/激活耗时基准（仅开发用）。

## 20. 文件结构

```
entry-table/
├── EntryTable.vue           # 装配 + 主表格模板 + 骨架样式（对外 API 全在这）
├── EntrySuggestLayer.vue    # 候选下拉层（纯展示，Teleport body 的 fixed 层；定位样式由上层算好传入）
├── cell.ts                  # 编辑域工具：writeCell（展示工具 alignClass/cssWidth 在 table-kernel）
├── types.ts                 # EntryRow / EntryColumn / EntrySuggest / EntrySuggestColumn
├── suggest.ts               # defineSuggest：带 Item 类型推导的候选配置声明（对外 API）
├── highlight.ts             # 候选命中词分词/高亮（splitKeywords/highlightText，EntrySuggestLayer 消费）
├── suggest-geometry.ts      # 候选层几何单源：行高/上限常量 + 高度估算 + fixed 视口定位纯函数（computeSuggestStyle；EntrySuggestLayer 与 use-suggest 共同依赖）
├── use-active-cell.ts       # 编辑态状态机：激活格快照/硬锁与重搜入口/按行跳格链 navColumnsOf
├── use-suggest.ts           # 候选状态机：防抖竞态/pickJumpTo/滚动退场（定位计算在 suggest-geometry.ts）
└── index.ts                 # 桶导出

列宽拖拽+持久化 / 列显隐+顺序+持久化 / 配置面板三件在 `components/ui/table-kernel/`
（2026-09-29 抽内核，与 DisplayTable 共享；storageNamespace 传 'butler-entry-table'，
老用户的列宽/列配置 localStorage key 一字不改）。
```

领域适配器 `components/domain/product-suggest.ts`（商品候选）；消费方私有列定义放页面目录（如 `pages/sale/pos-line-columns.ts`）。
开单/编辑共用的候选三件套（商品/单价格/税率）在 `pages/sale/sale-suggests.ts`（useSaleSuggests，依赖注入行数组/客户/行联动）——
"单据行"域单一实现：列定义、行状态机（use-sale-lines，编辑页传 `initialRows: 0` 空数组起步等详情回填）、
提交映射（saleItemsOf，与 filled 同序对齐校验错误下标）、校验定位（saleCellMarks）四件全共享（2026-09-29 编辑岛收口）。

## 21. 接入 checklist（常见错误）

- [ ] 页根给了 `flex h-full w-full flex-col`，表格区 `min-h-[340px] flex-1`（第 15 节）
- [ ] 留了一列不设 width（备注），吸收宽屏余量与拖拽增量
- [ ] 行对象全程原位变更，没有 map/spread 重建数组元素
- [ ] `insert-row`/`delete-row` 里同步 splice；删行走 `toastUndo`；删空补空白行
- [ ] 金额/数量输入列声明 `inputMode: 'decimal'`、右对齐；换算/合计在消费方，用 `utils/money`
- [ ] onChange 没有改写本格自身值；钳制/归一放提交前
- [ ] 商品搜索格用 suggest 列（不是 slot）；候选数字列走 render 防误染色
- [ ] 配了 `persistenceKey`（多实例不同 key）；`totalsLabel` ≤2 字
- [ ] 关键业务列 `hideable: false`、录入主链锚点 `movable: false`、档案带出字段 `lockedWhen`（**含名称列**——绑定行名称 = 重搜入口；漏配则绑定行名称是自由文本格，手打文本与 productId 绑定身份脱钩，2026-09-22 POS 实测发现的配置缺口）
- [ ] 保存校验失败按 `items.N.field` 映射回真实行号后 `focusCell` 定位，并传 `cell-errors` 标记全部非法格

## 22. 生产接入（sale/Pos.vue 样例）

- **数据流**：消费方持有响应式行数组、组件 v-model 原位改值，**严禁不可变替换行对象**（行对象身份 = 激活格/编辑态归属，替换即打断编辑；use-sale-lines 为原位变更实现）。
- **行内联动**：列定义 `onChange(row, index)`——单价/折扣率改动 → 折后单价重算（normRate 钳 0.01–100）、折后单价直改抹零 → 反算折扣率；**勿在 onChange 里改写本格自身值**（与输入打架；decimal 列净化/归一已由组件在输入期与退出激活时处理，归一有变化会补触发一次 onChange）。
- **选品**：productSuggest（§11.5）+ onPicked 补充语义——档案售价 → 折扣基准、折后单价 = 档案价 × 保留折扣率（REQUIREMENTS 3.3 换商品规则：单价刷新、数量/折扣/备注保留）；末行选品追加新空行。
- **保存校验失败**（VALIDATION_FAILED）：按 details 的 `items.N.field` 映射 `focusCell` 定位首个非法格——**filled 过滤后的下标 ≠ 行下标**，须回查 lines 取真实行号；并经 `cellErrors` prop 标记全部非法格（§4/§5）。
- **Ctrl+D 复制上一行** = `copy-row-above` 事件 → copyLineAbove（use-sale-lines：原位 Object.assign 保行身份、行唯一 key 不抄）。合计走 totals tfoot；persistenceKey=sale-pos。
- **版式**（2026-09-19 定稿）：单据头（客户/日期/单号）在上、结算栏收银式（应收大字主视觉；赊账/部分收款即时提示挂应收差额与客户应收余额——receivableList 仅在"要挂应收且已选客户"时查询）；保存成功留在本页连续开单 + toastAction"打印送货单"入口。PRD 3.3 布局条款已同步（无"左侧搜索区"，快捷键/常用商品明确不做）。

## 23. 自定义行 = 非库存商品销售（REQUIREMENTS 3.3）

从同行拿货不进货直接卖的货：手打名称/单位/数量/单价随单销售。实现口径——

- `product_id` 可空 + 名称/单位快照列（sales_order_items 迁移）；契约 `SalesItemInputSchema` productId 可空 + name 必填（服务端校验）+ unit 可选。
- 后端自定义行跳过出库/扣库存/成本快照（`SaleOutboundLine.productId` 可空，出库/冲正/作废循环过滤）。
- 前端金额列/`filled`/`totalPreview` 口径 = `productId != null || 名称非空`（行内联动与提交均带 name/unit）。
- 退换货不支持自定义行（ReturnCreateModal 按 productId 非空过滤，无库存可回滚）；毛利 v1 按 0 成本计（报表虚高，已标注口径）。
- 锁定接线：身份列与**名称列**都挂 `lockedWhen: (row) => row.productId != null`——绑定行锁身份、名称列降级为重搜入口（输不存在的商品离开即回填原商品名，防手打文本与绑定身份脱钩）；散客自定义行全放开（§7.3）。
