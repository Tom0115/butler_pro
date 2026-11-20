import type { ProColumn, ProSuggest } from '@/components/ui/pro-table';
import { DEFAULT_TAX_PERCENT, MAX_DISCOUNT_PERCENT, MIN_DISCOUNT_PERCENT } from '@butler/api-contracts';
import { groupDigits } from '@/utils/format';
import { lineAmountText, taxText } from '@/utils/money';
import { isEffectiveLine, normTaxRate, type ReturnLine } from './use-return-lines';

/** 退货明细列（2026-10-09 开单页整页化；2026-10-10 价格改三段计算器对齐销售开单）：
 *  数量 → 单价 → 折扣率 → 折后单价 → 金额 → 税率 → 税额——单价×折扣率=折后 的计算器
 *  结构与销售开单完全对称（改单价/折扣率联动折后，直改折后反推率）。
 *  税率/税额恒显（退货税率继承原单，无开票开关——退多少税是事实回滚不是本单意图）。
 *  自定义行：名称/规格/单位格只锁绑定行（productId 判据），折扣率无基准价恒 100。
 *  单价价格参考（该客户上次价/零售价面板） */
export function returnLineColumns(fns: {
  suggest: ProSuggest;
  taxRateSuggest: ProSuggest;
  priceSuggest: ProSuggest;
  onBaseChange: (line: ReturnLine) => void;
  onUnitPriceChange: (line: ReturnLine) => void;
}): ProColumn[] {
  return [
    {
      key: 'name',
      title: '商品名称',
      width: 250,
      movable: false,
      placeholder: '选商品；非库存商品直接手打名称',
      suggest: fns.suggest,
      // 绑定行的名称格降级为重搜入口：仍可激活搜索，输入是暂态——选中候选整组重写
      lockedWhen: (row) => (row as ReturnLine).productId != null,
    },
    {
      key: 'spec',
      title: '规格型号',
      // 弹性占满（全表唯一无宽列，独吃余量——与开单同构）
      minWidth: 160,
      lockedWhen: (row) => (row as ReturnLine).productId != null,
    },
    {
      key: 'unit',
      title: '单位',
      width: 60,
      align: 'center',
      lockedWhen: (row) => (row as ReturnLine).productId != null,
    },
    {
      key: 'qty',
      title: '数量',
      width: 100,
      align: 'right',
      inputMode: 'decimal',
      minimalDecimal: true,
      emptyDefault: '1',
      baselineBlankWhen: (row) => !isEffectiveLine(row as ReturnLine),
      warnZero: true,
    },
    {
      // 单价（录入的销售价，计算器输入一）：改它联动折后；价格参考面板挂在单价格
      key: 'listPrice',
      title: '单价',
      width: 100,
      align: 'right',
      inputMode: 'decimal',
      emptyDefault: '0',
      baselineBlankWhen: (row) => !isEffectiveLine(row as ReturnLine),
      warnZero: true,
      onChange: (row) => fns.onBaseChange(row as ReturnLine),
      suggest: fns.priceSuggest,
      format: (row) => groupDigits(String((row as ReturnLine).listPrice ?? '')),
    },
    {
      // 折扣率（计算器输入二）：原条款（当初几折卖的），默认 100 弱色；直改折后时反推
      key: 'discountRate',
      title: '折扣率',
      width: 90,
      align: 'right',
      inputMode: 'decimal',
      minimalDecimal: true,
      emptyDefault: '100',
      baselineBlankWhen: (row) => !isEffectiveLine(row as ReturnLine),
      min: MIN_DISCOUNT_PERCENT,
      max: MAX_DISCOUNT_PERCENT,
      onChange: (row) => fns.onBaseChange(row as ReturnLine),
      weakWhen: (row) => String((row as ReturnLine).discountRate ?? '').trim() === '100',
      format: (row) => {
        const v = String((row as ReturnLine).discountRate ?? '').trim();
        return v === '' ? '' : `${v}%`;
      },
    },
    {
      // 折后单价 = 单价 × 折扣率（计算器输出，最终退回口径）——直改反推折扣率
      key: 'unitPrice',
      title: '折后单价',
      width: 100,
      align: 'right',
      inputMode: 'decimal',
      emptyDefault: '0',
      baselineBlankWhen: (row) => !isEffectiveLine(row as ReturnLine),
      warnZero: true,
      onChange: (row) => fns.onUnitPriceChange(row as ReturnLine),
      format: (row) => groupDigits(String((row as ReturnLine).unitPrice ?? '')),
    },
    {
      key: 'amount',
      title: '金额',
      width: 110,
      align: 'right',
      editable: false,
      // 派生列显示时机（行生效才显示，与开单金额列同款）：空行是壳不算数据
      format: (row) => {
        const l = row as ReturnLine;
        return isEffectiveLine(l)
          ? groupDigits(lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'))
          : '';
      },
    },
    {
      key: 'taxRate',
      title: '税率',
      width: 72,
      align: 'right',
      inputMode: 'decimal',
      minimalDecimal: true,
      emptyDefault: String(DEFAULT_TAX_PERCENT),
      min: 0,
      max: 100,
      suggest: fns.taxRateSuggest,
      weakWhen: (row) => String((row as ReturnLine).taxRate ?? '').trim() === '0',
      format: (row) => {
        const l = row as ReturnLine;
        const v = String(l.taxRate ?? '').trim();
        if (v === '') return '';
        if (!isEffectiveLine(l) && v === '0') return '';
        return `${v}%`;
      },
    },
    {
      key: 'taxAmount',
      title: '税额',
      width: 90,
      align: 'right',
      editable: false,
      weakWhen: (row) => String((row as ReturnLine).taxRate ?? '').trim() === '0',
      format: (row) => {
        const l = row as ReturnLine;
        return isEffectiveLine(l)
          ? groupDigits(taxText(lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'), normTaxRate(l.taxRate)))
          : '';
      },
    },
    // 行备注（2026-10-10 对齐销售明细行备注）：随单提交/入库存档
    { key: 'remark', title: '备注', width: 110, placeholder: '行备注' },
    {
      key: 'code',
      title: '商品编码',
      width: 100,
      editable: false,
      format: (row) => (row as ReturnLine).code || '—',
      defaultHidden: true,
    },
    {
      key: 'brand',
      title: '品牌',
      width: 90,
      editable: false,
      format: (row) => (row as ReturnLine).brand || '—',
      defaultHidden: true,
    },
  ];
}
