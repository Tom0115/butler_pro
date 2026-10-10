import type { ProColumn, ProSuggest } from '@/components/ui/pro-table';
import { DEFAULT_TAX_RATE } from '@butler/api-contracts';
import { groupDigits } from '@/utils/format';
import { lineAmountText, taxText } from '@/utils/money';
import { isEffectiveLine, normTaxRate, type ReturnLine } from './use-return-lines';

/** 退货明细列（2026-10-09 开单页整页化）：POS 明细的退货裁剪版——无折扣率/无折后单价
 *  （退回单价即成交口径），列序 数量→单价→金额→税率→税额 与开单算式阅读序一致。
 *  税率/税额恒显（退货税率继承原单，无开票开关——退多少税是事实回滚不是本单意图）。
 *  自定义行（2026-10-10 灵活退货模型）：名称/规格/单位格只锁绑定行（productId 判据），
 *  手打名称行三格保持可编辑——只退钱不动库存。
 *  单价格参考（2026-10-10 对齐销售）：该客户上次价/零售价面板（priceSuggest），落格即弹
 *  显式选用；进货价不进面板——退货定价参照卖出价不参照成本 */
export function returnLineColumns(fns: {
  suggest: ProSuggest;
  taxRateSuggest: ProSuggest;
  priceSuggest: ProSuggest;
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
      key: 'unitPrice',
      title: '退回单价',
      width: 110,
      align: 'right',
      inputMode: 'decimal',
      emptyDefault: '0',
      baselineBlankWhen: (row) => !isEffectiveLine(row as ReturnLine),
      warnZero: true,
      format: (row) => groupDigits(String((row as ReturnLine).unitPrice ?? '')),
      // 单价格参考面板（2026-10-10 对齐销售）：该客户上次价/零售价，落格即弹、显式选用
      suggest: fns.priceSuggest,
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
      emptyDefault: String(DEFAULT_TAX_RATE),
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
