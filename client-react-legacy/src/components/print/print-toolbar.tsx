import { Button, InputNumber, Space, Typography } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import type { ReactNode } from 'react';

interface PrintToolbarProps {
  offsetY: number;
  offsetX: number;
  onOffsetY: (v: number) => void;
  onOffsetX: (v: number) => void;
  /** 单据可打印（未出库等状态时禁用打印按钮） */
  canPrint: boolean;
  onPrint: () => void;
  /** 附加提示（如"仅已出库单据可打印"警告） */
  children?: ReactNode;
}

/** 打印偏移校准条（毫米，正 = 下/右）+ 打印按钮；仅屏幕显示（打印时被 CSS 隐藏） */
export function PrintToolbar({
  offsetY,
  offsetX,
  onOffsetY,
  onOffsetX,
  canPrint,
  onPrint,
  children,
}: PrintToolbarProps) {
  return (
    <div
      className="print-controls"
      style={{ padding: 16, display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}
    >
      <Typography.Text strong>打印偏移校准（毫米，正=下/右）：</Typography.Text>
      <Space>
        <Typography.Text>上下</Typography.Text>
        <InputNumber
          min={-20}
          max={20}
          precision={1}
          value={offsetY}
          onChange={(v) => onOffsetY(v ?? 0)}
        />
        <Typography.Text>左右</Typography.Text>
        <InputNumber
          min={-20}
          max={20}
          precision={1}
          value={offsetX}
          onChange={(v) => onOffsetX(v ?? 0)}
        />
      </Space>
      <Button type="primary" icon={<PrinterOutlined />} disabled={!canPrint} onClick={onPrint}>
        打印
      </Button>
      {children}
    </div>
  );
}
