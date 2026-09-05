import { Select } from 'antd';
import type { PaymentMethod } from '@butler/api-contracts';

/** 支付方式选项（保持与各单据页原有顺序/文案一致；credit 语义按场景区分） */
const BASE_OPTIONS: Array<{ value: PaymentMethod; label: string }> = [
  { value: 'cash', label: '现金' },
  { value: 'wechat', label: '微信' },
  { value: 'alipay', label: '支付宝' },
  { value: 'bank', label: '银行转账' },
  { value: 'credit', label: '赊账' },
];

interface PaymentMethodSelectProps {
  value?: PaymentMethod;
  onChange?: (value: PaymentMethod) => void;
  /** credit（赊账）选项语义：default=赊账（销售开单/编辑）；offset=冲减应收（退换差价）；exclude=不含（收付流水） */
  credit?: 'default' | 'offset' | 'exclude';
  style?: React.CSSProperties;
  placeholder?: string;
}

/** 支付方式选择（现金/微信/支付宝/银行转账/赊账） */
export function PaymentMethodSelect({
  value,
  onChange,
  credit = 'default',
  style,
  placeholder,
}: PaymentMethodSelectProps) {
  const options = BASE_OPTIONS.filter((o) => o.value !== 'credit' || credit !== 'exclude').map(
    (o) =>
      o.value === 'credit' && credit === 'offset' ? { ...o, label: '冲减应收' } : o,
  );
  return (
    <Select
      style={style}
      value={value}
      placeholder={placeholder}
      onChange={(v) => onChange?.(v)}
      options={options}
    />
  );
}
