// 表格内核最小列形状（table-kernel）：内核 composable 与列配置面板真正消费的字段。
// 结构类型约束——EntryColumn / DisplayColumn 无需显式 extends，满足该形状即可传入内核
export interface KernelColumn {
  key: string;
  label: string;
  /** px 数字或原样字符串（'15%'）；不设 = 弹性列（均分剩余空间，宽度纪律：务必留一列不定宽） */
  width?: number | string;
  /** 拖宽下限 px，默认 60 */
  minWidth?: number;
  /** 默认 true；false 关闭拖拽手柄 */
  resizable?: boolean;
  /** 默认 true；false = 面板中恒显不可勾掉（关键业务列） */
  hideable?: boolean;
  /** 默认收起（首启与「重置」的展示集；hideable:false 时无效） */
  defaultHidden?: boolean;
  /** 默认 true；false = 位置墙（面板不可拖、其他列不得跨过它） */
  movable?: boolean;
}
