import type { VNodeChild } from 'vue';

// 开单表格行：键值对（列 key → 单元格值），由消费方定义行结构
export type EntryRow = Record<string, string | number | null | undefined>;

// 合计条分段（2026-09-28 表外固定合计条，与列解耦）：单据级汇总不回答"这一列加总多少"
// 而回答"这张单总共多少"，故不随列序/显隐/横向滚动移动。label 弱化标签 + value 强化数值，
// 均为消费方已格式化文本（组件零计算——数量不带 ¥、金额带 ¥ 由消费方格式化自带）
export interface EntryTotalSegment {
  label: string;
  value: string;
}

// 单元格候选补全（如商品名称列按关键词搜商品）：
// 表格负责下拉定位（滚动容器内的绝对定位层，随内容滚动）、键盘（↑↓ 换高亮、Enter/Tab 选中并跳格、Esc 关闭）、
// 防抖与异步竞态；消费方只提供"搜什么、一条候选怎么画、选中后往行里填什么"。业务无关——任何列都可挂。
// 用 defineSuggest<Item>() 声明可获得 Item 类型推导。
export interface EntrySuggest<Item = unknown> {
  // 按关键词取候选（同步或异步）；关键词 = 当前格输入值去空白
  search: (keyword: string, row: EntryRow, index: number) => Item[] | Promise<Item[]>;
  // 候选行渲染，默认 String(item)；给 columns（表格形式下拉）时此字段不生效
  render?: (item: Item) => VNodeChild;
  // 候选的稳定 key（列表 diff 用），默认用下标
  itemKey?: (item: Item) => string | number;
  // 选中回调：把候选写进行对象；随后组件自动跳到下一可编辑格
  onPick: (item: Item, row: EntryRow, index: number) => void;
  // 选中候选后焦点落点的列 key（须在可跳格链内）；缺省 = 下一可编辑格。
  // 商品候选配 'qty'：名称/规格/单位/价格已由 onPick 带出，选中即落数量格直改，不必逐格跳过
  pickJumpTo?: string;
  // 表格形式的下拉：给出即按列渲染（表头 + 列对齐的 mini 表格），不给则用 render 的列表形式
  columns?: EntrySuggestColumn<Item>[];
  // 触发搜索的最少字数，默认 1
  minLength?: number;
  // 防抖毫秒，默认 200
  debounce?: number;
  // 下拉宽度 px；实际取"单元格宽"与此值的较大者，默认 360
  width?: number;
  // 无匹配时的提示文案，默认"无匹配，回车跳下一格"（空态兼教键盘流）
  emptyText?: string;
  // 激活即展开（列级，默认 false）：落格（鼠标点击或键盘跳格激活）且格值 ≥ minLength
  // 时直接展开候选——给"落到就要用"的决策格（如开单单价格：价格参考不请自来）；
  // 搜索格勿开（跳格路过弹空候选是倒退）。默认保持"打字触发 + 点击非空格立即展开"
  openOnActivate?: boolean;
  // 结果到达不预选首项（列级，默认 false）：无高亮——层开时 Enter/Tab 是跳过（关层 +
  // 前进，不采用任何候选），↓ 才从首项开始导航、↑ 从末项；防抖/在途回车到达后同样
  // 不选首条。参考面板形态（openOnActivate 配套）：选用必须显式伸手。搜索格勿开——
  // "回车选首条"是搜索的核心流（坑⑭ 异步候选回车兜底）
  noInitialHighlight?: boolean;
}

// 表格形式下拉的一列（列对齐依赖真实表格，单元格 = item[key]，可用 render 自定义）
export interface EntrySuggestColumn<Item = unknown> {
  // item 的字段名（配 render 时可只是列标识）
  key: string;
  // 表头文案
  title: string;
  // 列宽：数字按 px，字符串原样；不给则均分剩余
  width?: number | string;
  align?: 'left' | 'center' | 'right';
  // 单元格渲染，默认 String(item[key])；给 render 时该列不参与命中高亮与 title 全文（消费方自理）
  render?: (item: Item) => VNodeChild | string;
  // 副行文本（弱色小字，渲染在主行下方，同样参与命中高亮）：把"名称+规格"这类长文本列折成
  // 固定行高的两行主列，替代多列平铺互相挤压；主/副行各自单行省略，td 的 title 兜底全文（主行\n副行）
  secondary?: (item: Item) => string;
}

// 开单表格列定义（动态传入，非固定列）：
// - editable = false 的列只展示（配合 format 做合计/换算列，如折扣价、金额）
// - slot 列完全交给消费方渲染（如商品搜索格），不参与 Enter 跳格
// - 列宽走 colgroup（table-layout: fixed）：未给 width 的列均分剩余空间；所有列都定宽时，
//   宽屏余量如何分配由浏览器决定——想让某列（如备注）吃掉余量，就不要给它 width
export interface EntryColumn {
  // ---- 身份与尺寸 ----
  // 列 key（对应行对象的属性名）
  key: string;
  // 表头文案
  label: string;
  // 列宽：数字按 px，字符串原样（如 '15%'）；未给 width 的列均分剩余空间
  // （拖拽调整列宽时，增量由未定宽的弹性列吸收；所有列都定宽时表格总宽跟随列宽之和）
  width?: number | string;
  align?: 'left' | 'center' | 'right';

  // ---- 编辑行为 ----
  // 是否可编辑（点击出输入框），默认 true
  editable?: boolean;
  // 行级动态锁：对本行返回 true 时该格锁定——无 suggest 的格不可激活（不进跳格链，文字颜色与其他格一致），
  // 有 suggest 的格降级为"重搜入口"（仍可激活输入搜索，离开未选中即回填原值）。
  // 典型：绑定系统商品的行锁身份字段（名称/规格/单位），谓词如 (row) => row.productId != null；
  // 未绑定行（散客自定义行）谓词为假，全部放开
  lockedWhen?: (row: Record<string, unknown>) => boolean;
  placeholder?: string;

  // ---- decimal 列规则 ----
  // decimal 金额规则的列标记（净化/归一/emptyDefault 挂它开关）：数量/金额列用 'decimal'——
  // decimal 列由组件接金额规则（输入期净化杂字符、退出激活时归一为 canonical 文本并钳
  // ±decimal(12,2) 位宽，见 use-active-cell）。DOM 属性在触屏设备上附带弹数字键盘、桌面惰性
  // （组件 2026-09-22 定稿桌面专用，字段因金额规则身份保留、绑定随之保留）
  inputMode?: 'text' | 'decimal' | 'numeric';
  // decimal 列的归一出口格式（默认 canonical 固定位小数，金额语义：12.5 → 12.50）：
  // minimal = 最简十进制文本——整数值不带小数位、非整数去掉多余尾零（数量/折扣率语义：
  // 5 → 5、2.5 → 2.5、2.555 → 2.56、20.00 → 20）
  minimalDecimal?: boolean;
  // decimal 列显式删空后的离格落值（各字段的业务基线，声明即文档）：数量 '1'（最小有效购买量，
  // 与选品默认数量同构）、单价 '0'（赠品/免费语义）、折扣率 '100'（无折扣，与 normRate 空值
  // 兜底同口径——落 '0' 经钳制 ≈ 白送事故）。编辑态 placeholder 灰字自动回退本值（预览离格落点）；
  // 未声明的列显式删空后维持空，漏填由提交 zod 兜底
  emptyDefault?: string;
  // decimal 列的语义值域（可选）：退出激活归一时把值钳制进 [min, max]（与 half-up 舍入、
  // ±decimal(12,2) 位宽钳制同点生效，先舍入后钳制）——落格即见生效值，显示/预览/落库
  // 三者恒等（税率 0–100、折扣率 0.01–100）。未声明维持仅位宽钳制，业务范围仍由
  // 提交 zod 兜底（API 直调等旁路入口的第二道墙）
  min?: number;
  max?: number;
  // 零值警示（0 可疑的 decimal 列：单价/折后单价/数量）：浏览态数字为 0 时染红——0 合法但可疑
  // （单价 0 = 赠品/漏录价；数量 0 = 幽灵行，不进合计不随单提交），红字是"请确认你是有意的"
  // 提示而非错误（与校验失败的红描边分属两个通道，共存不冲突）；无状态纯展示规则：值驱动，
  // 非 0 即消；编辑态不标（正在改时不吵），空白不标（未提交）
  warnZero?: boolean;
  // 低于下限警示（2026-09-24，业务无关）：消费方谓词，返回警示文案即染红（与零值警示
  // 同一视觉通道）+ 悬停 title 显示文案；null 不警示。用于"低于进货价"这类合法但可疑的
  // 软提醒——不拦截不弹窗，值驱动即改即消、编辑态不标（与 warnZero 同纪律）
  warnBelow?: (row: Record<string, unknown>) => string | null;

  // ---- 宽度与面板配置 ----
  // 拖拽调宽的下限（px），默认 60
  minWidth?: number;
  // 是否允许拖拽调整列宽，默认 true（表头右缘手柄，双击手柄重置回列定义宽度）
  resizable?: boolean;
  // 是否允许用户在「配置展示列」面板中隐藏，默认 true：关键业务列（如商品名称/数量）设 false 恒显
  // （面板中照常列出但禁用勾选；持久化的隐藏记录也不含恒显列）
  hideable?: boolean;
  // 未定制时的默认隐藏：首启与「重置」的展示集 = 定义顺序中未 defaultHidden 的列。
  // hideable:false 恒显列设置无效；持久化后以用户数据为准（默认集只管"从没定制过"和"重置"两个时点）
  defaultHidden?: boolean;
  // 是否允许用户在面板中拖拽调整位置，默认 true：false 的列是"位置墙"——自身无手柄不可拖，
  // 其他列的插入位置也被钳制不得跨过它（分段重排）。供消费方保护录入主链的语义顺序
  // （Enter 跳格链 = 可见列顺序，重排即录入流重排）
  movable?: boolean;

  // ---- 候选与联动 ----
  // 候选补全配置（见 EntrySuggest）；仅对可编辑列有效
  suggest?: EntrySuggest;
  // 该格值变化后的联动回调（每次输入触发，回调时 row 已写入新值；IME 组合中不触发）——
  // 用于行内联动计算（如单价×折扣率 → 折后单价）。勿在回调里改写本格自身值（会与正在进行的输入打架）；
  // decimal 列的净化与 canonical 归一已由组件处理（输入期净化 + 退出激活时 half-up 补齐/位宽钳制，
  // 归一有变化时会再触发一次本回调）；业务级校验仍放提交前（后端 zod 兜底不变）
  onChange?: (row: Record<string, unknown>, index: number) => void;

  // ---- 展示与插槽 ----
  // 非编辑态展示格式化（如金额两位小数）
  format?: (row: Record<string, unknown>) => string;
  // 浏览态弱色降噪：谓词为真时该格文本降为弱色（--et-text-weak，与序号/placeholder 同档）。
  // 用于"有格式输出但无业务含义"的占位（如开单空行金额列的 0.00：口径要求显示、视觉降档）。
  // 值驱动即改即消；warnZero/warnBelow 红字优先（警示 > 降噪，共配时红不丢）
  weakWhen?: (row: Record<string, unknown>) => boolean;
  // 自定义单元格插槽名（优先于编辑/展示）
  slot?: string;
}
