import type { EntryColumn, EntrySuggest } from '@/components/ui/entry-table';
import { groupDigits } from '@/utils/format';
import { lineAmountText } from '@/utils/money';
import type { PosLine } from './use-sale-lines';

export function posLineColumns(fns: {
  suggest: EntrySuggest;
  priceSuggest: EntrySuggest;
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
      // 绑定行的名称格降级为重搜入口（§7.3）：仍可激活搜索，输入是暂态——离开未选中即回填
      // 原商品名，换商品 = 选中候选整组重写。漏配此项时绑定行名称是自由文本格：手打文本与
      // productId 绑定身份脱钩（出库/库存/成本按旧商品，界面与打印却是手打字）
      lockedWhen: (row) => (row as PosLine).productId != null,
    },
    // 规格/单位：自定义行手输（空白即空白，无占位符）；绑定行由档案带出并锁定（3.3 字段锁定）
    {
      key: 'spec',
      label: '规格型号',
      width: 130,
      lockedWhen: (row) => (row as PosLine).productId != null,
    },
    {
      key: 'unit',
      label: '单位',
      width: 60,
      align: 'center',
      lockedWhen: (row) => (row as PosLine).productId != null,
    },
    {
      key: 'qty',
      label: '数量',
      width: 100,
      align: 'right',
      inputMode: 'decimal',
      minimalDecimal: true,
      emptyDefault: '1',
      // 零值红字警示：数量 0 的行不进合计、不随单提交（filled 过滤 qty > 0）——幽灵行信号
      warnZero: true,
    },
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
      // 最近成交价参考（3.3）：点击单价格弹出四档价格参考（保持当前/最近成交价/零售价/进货价）——
      // 显式选用，绝不自动带入；键盘流零破坏（默认高亮"保持当前"，Enter 即普通跳格）
      suggest: fns.priceSuggest,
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
        return effective
          ? groupDigits(lineAmountText(l.unitPrice ?? '0', l.qty ?? '0'))
          : '0.00';
      },
    },
    { key: 'remark', label: '备注', placeholder: '行备注' },
    {
      key: 'code',
      label: '商品编码',
      width: 100,
      editable: false,
      format: (row) => (row as PosLine).code || '—',
      defaultHidden: true,
    },
    {
      key: 'brand',
      label: '品牌',
      width: 90,
      editable: false,
      format: (row) => (row as PosLine).brand || '—',
      defaultHidden: true,
    },
  ];
}
