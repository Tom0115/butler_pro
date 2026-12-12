import type { VNodeChild } from 'vue';

// ProTable = 统一表格组件（TanStack Table v9 headless 引擎 + 自有皮肤与编辑域）。
// 两种形态：mode='display'（默认，数据表格：只读渲染/排序/选择/分页）与 mode='entry'
// （开单表格：键盘流/候选层/校验标记/fixedRows）。分层与设计决策见同目录 README.md。

// 行：键值对（列 key → 单元格值）。开单行由消费方定义结构；展示行可传任意 DTO
// （zod infer 产出的映射类型天然满足本约束——含数组/嵌套字段的接口需以 type 别名承载）
export type ProRow = Record<string, unknown>;

// 行主键值（rowKey 字段取值或函数返回值）
export type ProRowKeyValue = string | number;

// 选择键（v-model:selected-keys 的元素形态 = rowKey 取值）
export type ProSelectionKey = string | number;

// 排序状态（v-model:sorter，单列排序）：order = null 表示未排序（三态 asc → desc → 无）
export interface ProSorterState {
  key: string;
  order: 'asc' | 'desc' | null;
}

// 内置排序函数名（TanStack stock 注册子集）；自定义比较器接收两行的排序取值
// （sortValue 声明值，缺省为字段原值），返回负/零/正
export type ProSortFnName = 'basic' | 'alphanumeric' | 'text';
export type ProSortFnCompare = (a: string | number | null | undefined, b: string | number | null | undefined) => number;

// 分页配置：local = 本地切片（小数据全量在手），remote = 只渲染分页条并外抛翻页
// （数据由服务端分页给出，铁律 9 计算收口）；pagination = false / 不传 = 不分页
export type ProPagination =
  | { mode: 'local'; pageSize?: number }
  | { mode: 'remote'; total: number; pageSize?: number };

// 校验失败标记（entry 形态，受控）：每次保存失败传**新数组**（引用变化即重置内部撤下记录）；
// 格子收到有效输入即撤下该格标记、行增删（长度变化）全清；保存成功传空数组
export interface ProCellError {
  // 行下标（数据数组下标，与 cellErrors 锚定语义一致）
  row: number;
  // 列 key
  key: string;
  // 悬停展示的错误信息（缺省仅红描边不出 title）
  message?: string;
}

// 合计条分段（表外固定，与列解耦）：单据级/列表级汇总不随列序/显隐/横滚移动。
// label 弱化标签 + value 强化数值，均为消费方已格式化文本（组件零计算）
export interface ProSummarySegment {
  label: string;
  value: string;
}

// 单元格候选补全（entry 形态，业务无关）：表格管下拉定位/键盘/防抖/异步竞态，
// 消费方管搜什么/怎么画/填什么。用 defineSuggest<Item>() 声明可获得 Item 类型推导
export interface ProSuggest<Item = unknown> {
  // 按关键词取候选（同步或异步）；关键词 = 当前格输入值去空白
  search: (keyword: string, row: ProRow, index: number) => Item[] | Promise<Item[]>;
  // 候选行渲染，默认 String(item)；给 columns（表格形式下拉）时此字段不生效
  render?: (item: Item) => VNodeChild;
  // 候选的稳定 key（列表 diff 用），默认用下标
  itemKey?: (item: Item) => string | number;
  // 选中回调：把候选写进行对象；随后组件自动跳到下一可编辑格（或 pickJumpTo 指定格）
  onPick: (item: Item, row: ProRow, index: number) => void;
  // 选中候选后焦点落点的列 key（须在可跳格链内）；缺省 = 下一可编辑格
  pickJumpTo?: string;
  // 表格形式的下拉：给出即按列渲染（表头 + 列对齐的 mini 表格），不给则用 render 的列表形式
  columns?: ProSuggestColumn<Item>[];
  // 触发搜索的最少字数，默认 1
  minLength?: number;
  // 防抖毫秒，默认 200
  debounce?: number;
  // 下拉宽度 px；实际取"单元格宽"与此值的较大者，默认 360
  width?: number;
  // 无匹配时的提示文案，默认"无匹配，回车跳下一格"（空态兼教键盘流）
  emptyText?: string;
  // 激活即展开（列级，默认 false）：落格（鼠标点击或键盘跳格激活）且格值 ≥ minLength 时直接
  // 展开候选——给"落到就要用"的决策格（如开单单价格：价格参考不请自来）；搜索格勿开。
  // "有值"判定基线视同空（值 = 列 emptyDefault 不触发，2026-10-05 对齐显示门控/Ctrl+D
  // 口径——blur 落基线不该骗出无内容面板）；基线态也该弹的列显式开 activateOnBaseline
  openOnActivate?: boolean;
  // 基线值也触发非打字入口（落格即弹/点击即候选，列级，默认 false）：基线态面板内容
  // 同样有用的列开此项——如税率（法定档速选在默认 0 时就该看得见）；单价这类"基线 =
  // 还没有可参考信息"的列勿开
  activateOnBaseline?: boolean;
  // 结果到达不预选首项（列级，默认 false）：无高亮——层开时 Enter/Tab 是跳过，↓ 才开始导航；
  // 参考面板形态（openOnActivate 配套）。搜索格勿开——"回车选首条"是搜索的核心流
  noInitialHighlight?: boolean;
}

// 表格形式下拉的一列（列对齐依赖真实表格，单元格 = item[key]，可用 render 自定义）
export interface ProSuggestColumn<Item = unknown> {
  // item 的字段名（配 render 时可只是列标识）
  key: string;
  // 表头文案
  title: string;
  // 列宽：数字按 px，字符串原样；不给则均分剩余
  width?: number | string;
  align?: 'left' | 'center' | 'right';
  // 单元格渲染，默认 String(item[key])；给 render 时该列不参与命中高亮与 title 全文
  render?: (item: Item) => VNodeChild | string;
  // 副行文本（弱色小字，主行下方，同样参与命中高亮）：把"名称+规格"折成固定行高两行主列
  secondary?: (item: Item) => string;
}

// 列定义（两种形态共用一张字段表；entry 专属字段在 display 形态被忽略，反之亦然）：
// - editable = false 的列只展示（配合 format 做合计/换算列，如折扣价、金额）
// - slot 列完全交给消费方渲染（entry 跳格链排除；display 常用于操作列/状态列/行内编辑列）
// - 列宽走 colgroup（table-layout: fixed）：未给 width 的列均分剩余空间（弹性列纪律：
//   务必留一列不定宽吃余量；所有列都定宽时表格总宽跟随列宽之和，横向滚动消化）
export interface ProColumn {
  // ---- 身份与尺寸 ----
  // 列 key（对应行对象的属性名）
  key: string;
  // 表头文案（命名对齐 naive NDataTable / antd Table 的 columns.title）
  title: string;
  // 列宽：数字按 px，字符串原样（如 '15%'）；未给 width 的列均分剩余空间
  width?: number | string;
  // 定义宽即最终宽：该列不参与首启基线量宽（autoBaseline），恒用 width 声明值。
  // 用于取值是有限枚举、但枚举集合会随业务扩张的列（类型/状态类）——这类列一旦按内容
  // 量宽，库里新出现一个更宽的标签就会改变列宽，差额被弹性列吸收，整表列分隔线随之位移，
  // 像素基线反复翻面（坑 70 根治法）。用户拖宽仍优先（覆盖值不受影响）
  lockWidth?: boolean;
  align?: 'left' | 'center' | 'right';

  // ---- 展示行为（display 生效；format/slot/weakWhen 两形态通用）----
  // 可排序（表头点击三态 asc → desc → 无；remote 模式只外抛不本地重排）
  sorter?: boolean;
  // 排序取值（默认取字段原值）；数值列必给（否则按字符串排，2/10/9 会排成 10/2/9）
  sortValue?: (row: Record<string, unknown>) => string | number | null | undefined;
  // 排序比较器：内置名或自定义比较（接收两行的 sortValue 取值）
  sortFn?: ProSortFnName | ProSortFnCompare;
  // 固定列（display 形态；对齐 naive/antd 的 fixed）。固定列必须定宽（sticky 偏移按列宽
  // 计算，弹性列固定无意义）；左固定 = 冻结在序号列右侧，右固定 = 冻结在滚动区右缘
  fixed?: 'left' | 'right';
  // 非编辑态展示格式化（如金额两位小数；display 形态的默认文本通道）
  format?: (row: Record<string, unknown>) => string;
  // 浏览态弱色降噪：谓词为真时该格文本降为弱色（"有格式输出但无业务含义"的占位）。
  // 值驱动即改即消；warnZero/warnBelow 红字优先（警示 > 降噪）
  weakWhen?: (row: Record<string, unknown>) => boolean;
  // 自定义单元格插槽名（优先于编辑/展示；slot 列不参与 entry 跳格链）
  slot?: string;
  // slot 格贴边自理（默认 false：slot 格吃与文本格同 token 的格内衬，操作列等不再
  // 手工补 padding 且与相邻文本列基线对齐；整格自绘背景/满格交互时声明 true 退出）
  bleed?: boolean;

  // ---- 编辑行为（entry 形态）----
  // 是否可编辑（点击出输入框），默认 true
  editable?: boolean;
  // 行级动态锁：对本行返回 true 时该格锁定——无 suggest 的格不可激活（不进跳格链），
  // 有 suggest 的格降级为"重搜入口"（仍可激活输入搜索，离开未选中即回填原值）。
  // 典型：绑定系统商品的行锁身份字段（名称/规格/单位），谓词如 (row) => row.productId != null
  lockedWhen?: (row: Record<string, unknown>) => boolean;
  placeholder?: string;
  // decimal 金额规则的列标记（净化/归一/emptyDefault 挂它开关）：输入期净化杂字符、
  // 退出激活时归一为 canonical 文本并钳 ±decimal(12,2) 位宽（规则与 MoneyInput 同源）
  inputMode?: 'text' | 'decimal' | 'numeric';
  // decimal 列的归一出口格式（默认 canonical 固定位小数：12.5 → 12.50）：
  // minimal = 最简十进制文本（数量/折扣率语义：5 → 5、2.50 → 2.5）
  minimalDecimal?: boolean;
  // decimal 列显式删空后的离格落值（各字段业务基线：数量 '1'、单价 '0'、折扣率 '100'）；
  // 编辑态 placeholder 灰字自动回退本值；未声明的列显式删空后维持空（提交 zod 兜底）
  emptyDefault?: string;
  // 基线视同空的行谓词（entry 列级，2026-10-05 第四面对齐定稿）：谓词为真且值 =
  // emptyDefault（含 blur 归一形态）→ 该格按空呈现，组件三面单源处理——浏览文本留白、
  // 零值/下限警示不触发、编辑初值从空开始。值层不动（blur 落基线/参与计算照旧）。
  // 勿在 format 里手写基线守卫（归一形态陷阱两度咬人，比较统一走组件）。无效行基线
  // 噪声的列启用（数量/单价/折后单价/折扣率）；税率不用（基线 0 与"0%（免税）"面板配套可见）
  baselineBlankWhen?: (row: ProRow) => boolean;
  // decimal 列的语义值域：退出激活归一时把值钳制进 [min, max]（先舍入后钳制）
  min?: number | string;
  max?: number | string;
  // 零值警示（0 可疑的 decimal 列）：浏览态数字为 0 时染红——0 合法但可疑（赠品/漏录价），
  // 红字是"请确认你是有意的"软提示；值驱动，非 0 即消，编辑态不标
  warnZero?: boolean;
  // 低于下限警示：消费方谓词，返回警示文案即染红（与零值警示同一视觉通道）+ 悬停 title；
  // null 不警示；不拦截（合法但可疑的软提醒，如"低于进货价"）
  warnBelow?: (row: Record<string, unknown>) => string | null;

  // ---- 宽度与面板配置（两形态通用）----
  // 拖拽调宽的下限（px），默认 60
  minWidth?: number;
  // 是否允许拖拽调整列宽，默认 true（表头右缘手柄；拖拽显示实时像素，双击自适应内容宽，
  // Shift+双击重置回列定义宽度，Shift+拖拽邻列补偿）
  resizable?: boolean;
  // 是否允许在「配置展示列」面板中隐藏，默认 true：关键业务列设 false 恒显
  hideable?: boolean;
  // 未定制时的默认隐藏：首启与「重置」的展示集 = 定义顺序中未 defaultHidden 的列
  defaultHidden?: boolean;
  // 是否允许在面板中拖拽调整位置，默认 true：false 的列是"位置墙"——自身无手柄不可拖，
  // 其他列的插入位置也被钳制不得跨过它（保护录入主链的语义顺序）
  movable?: boolean;

  // ---- 候选与联动（entry 形态）----
  // 候选补全配置（见 ProSuggest）；仅对可编辑列有效
  suggest?: ProSuggest;
  // 该格值变化后的联动回调（每次输入触发，回调时 row 已写入新值；IME 组合中不触发）——
  // 用于行内联动计算（如单价×折扣率 → 折后单价）。勿在回调里改写本格自身值
  onChange?: (row: Record<string, unknown>, index: number) => void;
}
