import { useState } from 'react';
import { Button, DatePicker, Space, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import type { InventorySummaryRow } from '@butler/api-contracts';
import { reportApi } from '../../api/report';
import { FillTable } from '../../components/fill-table';
import { money } from '../../utils/format';

/** 进销存汇总（3.6，时间段 × 商品）：期初/采购入库/销售出库/退货/调整盘盈亏/期末 */
export default function InventorySummaryReportPage() {
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const query = useQuery({
    queryKey: ['report', 'inventory-summary', range[0].format('YYYY-MM-DD'), range[1].format('YYYY-MM-DD')],
    queryFn: () =>
      reportApi.inventorySummary({
        startDate: range[0].format('YYYY-MM-DD'),
        endDate: range[1].format('YYYY-MM-DD'),
      }),
  });

  const columns: ColumnsType<InventorySummaryRow> = [
    { title: '编码', dataIndex: 'productCode', width: 80 },
    { title: '商品', dataIndex: 'productName', ellipsis: true },
    { title: '单位', dataIndex: 'unitName', width: 60, render: (v) => v ?? '—' },
    { title: '期初数量', dataIndex: 'openingQty', width: 90, align: 'right', render: (v) => v },
    { title: '期初金额', dataIndex: 'openingAmount', width: 110, align: 'right', render: money },
    { title: '采购入库', dataIndex: 'purchaseIn', width: 90, align: 'right', render: (v) => v },
    { title: '销售出库', dataIndex: 'saleOut', width: 90, align: 'right', render: (v) => v },
    { title: '退货净额', dataIndex: 'returnNet', width: 90, align: 'right', render: (v) => v },
    { title: '调整盘盈亏', dataIndex: 'adjustNet', width: 100, align: 'right', render: (v) => v },
    {
      title: '期末数量',
      dataIndex: 'closingQty',
      width: 90,
      align: 'right',
      render: (v) => <Typography.Text strong>{v}</Typography.Text>,
    },
    {
      title: '期末金额',
      dataIndex: 'closingAmount',
      width: 110,
      align: 'right',
      render: (v) => <Typography.Text strong>{money(v)}</Typography.Text>,
    },
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>进销存汇总</Typography.Title>
      <Space style={{ marginBottom: 12 }} wrap>
        <DatePicker.RangePicker
          value={range}
          onChange={(v) => v && v[0] && v[1] && setRange([v[0], v[1]])}
        />
        <Button icon={<ReloadOutlined />} onClick={() => query.refetch()} />
        <Typography.Text type="secondary">
          库存金额按商品当前移动加权均价估值（A2）
        </Typography.Text>
      </Space>
      <FillTable
        tableKey="report.inventory-summary"
        rowKey="productId"
        size="small"
        columns={columns}
        dataSource={query.data?.list ?? []}
        loading={query.isFetching}
        scroll={{ x: 1200 }}
        pagination={{ pageSize: 20, showSizeChanger: false, showTotal: (t) => `共 ${t} 条` }}
      />
    </div>
  );
}
