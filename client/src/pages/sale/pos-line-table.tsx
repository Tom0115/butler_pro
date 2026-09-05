import { AutoComplete, Button, InputNumber } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import type { RefObject } from 'react';
import { money } from '../../utils/format';
import { cmpMoney, discountPriceText, lineAmountText } from '../../utils/money';
import type { PosLine } from './use-sale-lines';

interface PosLineTableProps {
  lines: PosLine[];
  /** 商品候选（远程搜索结果） */
  productOptions: Array<{ value: number; label: string }>;
  onProductSearch: (text: string) => void;
  /** 数量输入框 ref 表（选中商品后焦点跳数量） */
  qtyRefs: RefObject<Map<number, { focus: () => void }>>;
  patch: (key: number, part: Partial<PosLine>) => void;
  pickProduct: (key: number, productId: number) => void;
  onRateChange: (key: number, listPrice: string, rate: number | null) => void;
  onUnitPriceChange: (key: number, listPrice: string, price: string | null) => void;
  removeLine: (key: number) => void;
}

/** 开单行表格（3.3 手写单据式行内交互，键盘流：回车选中 → 焦点跳数量） */
export function PosLineTable({
  lines,
  productOptions,
  onProductSearch,
  qtyRefs,
  patch,
  pickProduct,
  onRateChange,
  onUnitPriceChange,
  removeLine,
}: PosLineTableProps) {
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
      <thead>
        <tr style={{ textAlign: 'left', borderBottom: '2px solid #f0f0f0' }}>
          <th style={{ padding: '6px 4px', width: 300 }}>商品名称（输入回车选中）</th>
          <th style={{ padding: '6px 4px', width: 110 }}>规格型号</th>
          <th style={{ padding: '6px 4px', width: 100 }}>数量</th>
          <th style={{ padding: '6px 4px', width: 60 }}>单位</th>
          <th style={{ padding: '6px 4px', width: 110 }}>单价</th>
          <th style={{ padding: '6px 4px', width: 90 }}>折扣率</th>
          <th style={{ padding: '6px 4px', width: 110 }}>折后单价</th>
          <th style={{ padding: '6px 4px', width: 110, textAlign: 'right' }}>金额</th>
          <th style={{ width: 40 }} />
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => {
          const amount = l.productId != null ? lineAmountText(l.unitPrice ?? '0', l.qty ?? '0') : '0.00';
          return (
            <tr key={l.key} style={{ borderBottom: '1px solid #f5f5f5' }}>
              <td
                style={{ padding: '4px' }}
                onKeyDown={(e) => {
                  // 回车选中首条（3.3 键盘流）：异步选项到达后 rc-select 不自动高亮首条
                  // （aria-activedescendant=-1），原生 Enter 落空——此时显式选首条兜底；
                  // 已有激活项（aria 指向具体选项）时交给原生路径，不双重触发
                  if (e.key !== 'Enter' || productOptions.length === 0) return;
                  const activeEl = document.activeElement as HTMLElement | null;
                  const active = activeEl?.getAttribute('aria-activedescendant') ?? '';
                  if (active && !active.endsWith('-1')) return;
                  e.preventDefault();
                  pickProduct(l.key, productOptions[0].value);
                }}
              >
                <AutoComplete
                  style={{ width: '100%' }}
                  value={l.productId != null ? `${l.code} ${l.name}` : undefined}
                  options={productOptions}
                  onSearch={(t) => {
                    onProductSearch(t);
                    if (l.productId != null) patch(l.key, { productId: undefined });
                  }}
                  onSelect={(v) => pickProduct(l.key, Number(v))}
                  onFocus={() => onProductSearch('')}
                />
              </td>
              <td style={{ padding: '4px', color: '#888' }}>{l.spec ?? '—'}</td>
              <td style={{ padding: '4px' }}>
                <InputNumber
                  stringMode
                  ref={(el) => {
                    if (el) qtyRefs.current?.set(l.key, el);
                  }}
                  min="0"
                  precision={2}
                  value={l.qty}
                  onChange={(v) => patch(l.key, { qty: v })}
                  style={{ width: '100%' }}
                />
              </td>
              <td style={{ padding: '4px', color: '#888' }}>{l.unitName ?? '—'}</td>
              <td style={{ padding: '4px' }}>
                <InputNumber
                  stringMode
                  min="0"
                  precision={2}
                  value={cmpMoney(l.listPrice, 0) === 0 ? null : l.listPrice}
                  onChange={(v) =>
                    patch(l.key, {
                      listPrice: v ?? '0',
                      unitPrice: discountPriceText(v ?? '0', l.discountRate),
                    })
                  }
                  style={{ width: '100%' }}
                />
              </td>
              <td style={{ padding: '4px' }}>
                <InputNumber
                  min={0.01}
                  max={100}
                  precision={2}
                  value={l.discountRate}
                  onChange={(v) => onRateChange(l.key, l.listPrice, v)}
                  style={{ width: '100%' }}
                />
              </td>
              <td style={{ padding: '4px' }}>
                <InputNumber
                  stringMode
                  min="0"
                  precision={2}
                  value={l.unitPrice}
                  onChange={(v) => onUnitPriceChange(l.key, l.listPrice, v)}
                  style={{ width: '100%' }}
                />
              </td>
              <td style={{ padding: '4px', textAlign: 'right', fontWeight: 600 }}>{money(amount)}</td>
              <td style={{ textAlign: 'center' }}>
                <Button type="text" size="small" danger icon={<DeleteOutlined />} onClick={() => removeLine(l.key)} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
