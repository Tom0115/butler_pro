import { useState } from 'react';
import { Button, DatePicker, Space, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import type { PurchaseReportRow } from '@butler/api-contracts';
import { reportApi } from '../../api/report';
import { FillTable } from '../../components/fill-table';
import { money } from '../../utils/format';

/** 采购报表（3.6，时间段 × 供应商）：单数/订购金额/入库金额 */
export default function PurchaseReportPage() {
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const query = useQuery({
    queryKey: ['report', 'purchase', range[0].format('YYYY-MM-DD'), range[1].format('YYYY-MM-DD')],
    queryFn: () =>
      reportApi.purchaseReport({
        startDate: range[0].format('YYYY-MM-DD'),
        endDate: range[1].format('YYYY-MM-DD'),
      }),
  });

  const columns: ColumnsType<PurchaseReportRow> = [
    { title: '供应商', dataIndex: 'supplierName', ellipsis: true },
    { title: '采购单数', dataIndex: 'orderCount', width: 100, align: 'right' },
    {
      title: '订购金额',
      dataIndex: 'orderAmount',
      width: 130,
      align: 'right',
      render: (v) => <Typography.Text strong>{money(v)}</Typography.Text>,
    },
    {
      title: '已入库金额',
      dataIndex: 'receiptAmount',
      width: 130,
      align: 'right',
      render: (v) => money(v),
    },
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>采购报表</Typography.Title>
      <Space style={{ marginBottom: 12 }} wrap>
        <DatePicker.RangePicker
          value={range}
          onChange={(v) => v && v[0] && v[1] && setRange([v[0], v[1]])}
        />
        <Button icon={<ReloadOutlined />} onClick={() => query.refetch()} />
      </Space>
      <FillTable
        tableKey="report.purchase"
        rowKey="supplierId"
        columns={columns}
        dataSource={query.data?.list ?? []}
        loading={query.isFetching}
        pagination={{ pageSize: 20, showSizeChanger: false, showTotal: (t) => `共 ${t} 条` }}
      />
    </div>
  );
}
