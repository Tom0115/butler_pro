import type { LocaleText } from 'ag-grid-community';

/**
 * AG Grid 中文文案（LocaleText 键名由类型校验，拼错编译期报错）。
 * 只收录项目功能面会用到的键；未收录键回退英文原文，缺一个不影响其余。
 */
export const dataTableLocaleZh: LocaleText = {
  // 空态 / 加载
  noRowsToShow: '暂无数据',
  loadingOoo: '加载中…',

  // 筛选面板
  searchOoo: '搜索…',
  filterOoo: '筛选',
  selectAll: '(全选)',
  selectAllSearchResults: '(全选搜索结果)',
  addCurrentSelectionToFilter: '将当前选择纳入筛选',
  blanks: '(空白)',
  noMatches: '无匹配项',
  equals: '等于',
  notEqual: '不等于',
  blank: '为空',
  notBlank: '不为空',
  empty: '请选择',
  lessThan: '小于',
  greaterThan: '大于',
  lessThanOrEqual: '小于等于',
  greaterThanOrEqual: '大于等于',
  inRange: '介于',
  inRangeStart: '起始值',
  inRangeEnd: '结束值',
  contains: '包含',
  notContains: '不包含',
  startsWith: '开头是',
  endsWith: '结尾是',
  before: '早于',
  after: '晚于',
  andCondition: '并且',
  orCondition: '或者',
  applyFilter: '应用',
  resetFilter: '重置',
  clearFilter: '清空',
  cancelFilter: '取消',
  textFilter: '文本筛选',
  numberFilter: '数字筛选',
  dateFilter: '日期筛选',
  setFilter: '集合筛选',
  dateFormatOoo: 'yyyy-mm-dd',
  invalidDate: '无效日期',
  invalidNumber: '无效数字',
  true: '是',
  false: '否',

  // 表头列菜单
  pinColumn: '固定列',
  pinLeft: '固定在左侧',
  pinRight: '固定在右侧',
  noPin: '取消固定',
  sortAscending: '升序',
  sortDescending: '降序',
  sortUnSort: '取消排序',
  autosizeThisColumn: '自适应本列宽',
  autosizeAllColumns: '自适应全部列宽',
  resetColumns: '重置列',
  columns: '列',
  columnChooser: '选择列',
  filters: '筛选',

  // 剪贴板 / 导出
  copy: '复制',
  copyWithHeaders: '复制（含表头）',
  copyWithGroupHeaders: '复制（含分组表头）',
  paste: '粘贴',
  export: '导出',
  csvExport: '导出 CSV',
  excelExport: '导出 Excel',
};
