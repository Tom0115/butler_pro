import type { EntryColumn, EntrySuggest } from '@/components/ui/entry-table';
import { groupDigits } from '@/utils/format';
import { lineAmountText } from '@/utils/money';
import type { PosLine } from './use-sale-lines';

/** 销售开单明细列（3.3 默认列集：名称/规格/单位/数量/单价/折扣率/折后单价/金额/备注；
 *  编码/品牌默认收起——候选下拉已展示，面板可开）。名称列是录入主链锚点（位置墙）：
 *  Enter 跳格链 = 名称 → 数量 → 单价 → 折扣率 → 折后单价 → 备注（绑定行的身份格已锁定不进链）；
 *  单价/折扣率/折后单价的行内联动经 onChange 回调进 useSaleLines */
export function posLineColumns(fns: {
  suggest: EntrySuggest;
  onBaseChange: (line: PosLine) => void;
  onUnitPriceChange: (line: PosLine) => void;
}): EntryColumn[] {
  return [
    {
      key: 'name',
      label: '商品名称',
      width: 260,
      movable: false,
      placeholder: '输入编码/名称/规格/品牌',
      suggest: fns.suggest,
    },
    // 规格/单位：自定义行手输（空白即空白，无占位符）；绑定行由档案带出并锁定（3.3 字段锁定）
    { key: 'spec', label: '规格型号', width: 130, lockedWhen: (row) => (row as PosLine).productId != null },
    { key: 'unit', label: '单位', width: 60, lockedWhen: (row) => (row as PosLine).productId != null },
    { key: 'qty', label: '数量', width: 100, align: 'right', inputMode: 'decimal', minimalDecimal: true, emptyDefault: '1' },
    {
      key: 'listPrice',
      label: '单价',
      width: 110,
      align: 'right',
      inputMode: 'decimal',
      emptyDefault: '0',
      // 零值红字警示：0 = 赠品 or 漏录价的确认提示（合法不拦截，与校验红描边两个通道）
      warnZero: true,
      onChange: (row) => fns.onBaseChange(row as PosLine),
      // 浏览态千分位（编辑态裸值，与折扣率 % 同款"浏览带格式、编辑裸值"哲学）
      format: (row) => groupDigits(String((row as PosLine).listPrice ?? '')),
    },
    {
      key: 'discountRate',
      label: '折扣率',
      width: 90,
      align: 'right',
      inputMode: 'decimal',
      minimalDecimal: true,
      emptyDefault: '100',
      onChange: (row) => fns.onBaseChange(row as PosLine),
      // 浏览态带 % 后缀、编辑态裸数值；空值显示空——"无折扣按 100 计"的兜底在 normRate，
      // 显示层不强加。满折扣（100）降噪显示 —（每行 100 是最大噪音源，与编码/品牌空值 — 同款
      // 纯展示糖）；存储/契约仍是裸百分比数字文本，% 也是展示糖
      format: (row) => {
        const v = String((row as PosLine).discountRate ?? '').trim();
        if (v === '') return '';
        return v === '100' ? '—' : `${v}%`;
      },
    },
    {
      key: 'unitPrice',
      label: '折后单价',
      width: 110,
      align: 'right',
      inputMode: 'decimal',
      emptyDefault: '0',
      warnZero: true,
      onChange: (row) => fns.onUnitPriceChange(row as PosLine),
      format: (row) => groupDigits(String((row as PosLine).unitPrice ?? '')),
    },
    {
      key: 'amount',
      label: '金额',
      width: 110,
      align: 'right',
      editable: false,
      format: (row) => {
        const l = row as PosLine;
        // 有效行（标准行已选商品 / 自定义行已手打名称）才算金额——与 filled/totalPreview 同口径
        const effective = l.productId != null || (l.name ?? '').trim() !== '';
        return effective ? groupDigits(lineAmountText(l.unitPrice ?? '0', l.qty ?? '0')) : '0.00';
      },
    },
    { key: 'remark', label: '备注', placeholder: '行备注' },
    { key: 'code', label: '商品编码', width: 100, editable: false, format: (row) => (row as PosLine).code || '—', defaultHidden: true },
    { key: 'brand', label: '品牌', width: 90, editable: false, format: (row) => (row as PosLine).brand || '—', defaultHidden: true },
  ];
}
