import type { ReactNode } from 'react';
import { App, Button, Typography } from 'antd';
import { MinusCircleOutlined, PlusOutlined } from '@ant-design/icons';
import { money } from '../../utils/format';
import { lineAmountText } from '../../utils/money';

/**
 * Form.List 商品明细行的公共原子（采购开单 / 免单直入 / 采购退货 / 销售退换货共用）：
 * 行金额预览、删行保护、添加行按钮。行结构（字段名/占位文案/宽度）各页不同，留在页面内组装。
 */

/** 行金额预览 = round2(单价 × 数量)，与服务端 lineAmount 同口径；仅展示，以服务端落库为准（9.10） */
export function LineAmountPreview({
  unitPrice,
  qty,
  width = 90,
}: {
  unitPrice?: string | null;
  qty?: string | null;
  width?: number;
}) {
  return (
    <Typography.Text type="secondary" style={{ width, display: 'inline-block' }}>
      {money(lineAmountText(unitPrice ?? '0', qty ?? '0'))}
    </Typography.Text>
  );
}

/** 删行图标：仅剩一行时拦截删除并提示（防把明细删空） */
export function RemoveLineIcon({ canRemove, onRemove }: { canRemove: boolean; onRemove: () => void }) {
  const { message } = App.useApp();
  return (
    <MinusCircleOutlined
      style={{ color: '#999' }}
      onClick={() => (canRemove ? onRemove() : message.warning('至少保留一条明细'))}
    />
  );
}

/** "添加商品行"虚线整行按钮 */
export function AddLineButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <Button type="dashed" icon={<PlusOutlined />} onClick={onClick} block>
      {children}
    </Button>
  );
}
