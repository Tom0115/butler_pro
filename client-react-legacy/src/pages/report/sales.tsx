import { useState } from 'react';
import { Button, DatePicker, Radio, Space, Typography } from 'antd';
import type { ICellRendererParams, ValueFormatterParams } from 'ag-grid-community';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import type { SalesReportRow } from '@butler/api-contracts';
import { PAYMENT_METHOD_NAMES } from '@butler/api-contracts';
import { reportApi } from '../../api/report';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
import { money } from '../../utils/format';
import { isNegMoney } from '../../utils/money';
import { usePermission } from '../../hooks/use-permission';

type GroupBy = 'day' | 'product' | 'customer' | 'paymentMethod';

const GROUP_LABELS: Record<GroupBy, string> = {
  day: '按日',
  product: '按商品',
  customer: '按客户',
  paymentMethod: '按支付方式',
};

/** 销售报表（3.6）：日/商品/客户/支付方式维度；成本毛利仅 report.profit 角色（A5） */
export default function SalesReportPage() {
  const { has } = usePermission();
  const canSeeProfit = has('report.profit');
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().startOf('month'), dayjs()]);
  const [groupBy, setGroupBy] = useState<GroupBy>('day');

  const query = useQuery({
    queryKey: ['report', 'sales', groupBy, range[0].format('YYYY-MM-DD'), range[1].format('YYYY-MM-DD')],
    queryFn: () =>
      reportApi.salesReport({
        groupBy,
        startDate: range[0].format('YYYY-MM-DD'),
        endDate: range[1].format('YYYY-MM-DD'),
      }),
  });

  const R = 'ag-right-aligned-cell';
  const RH = 'ag-right-aligned-header';
  const columns: AgTableColumn<SalesReportRow>[] = [
    {
      field: 'key',
      headerName: GROUP_LABELS[groupBy],
      flex: 1,
      minWidth: 140,
      tooltipField: 'key',
      valueFormatter: (p: ValueFormatterParams<SalesReportRow, string>) =>
        groupBy === 'paymentMethod'
          ? String(PAYMENT_METHOD_NAMES[p.value as keyof typeof PAYMENT_METHOD_NAMES] ?? p.value ?? '')
          : String(p.value ?? ''),
    },
    { field: 'orderCount', headerName: '销售单数', width: 100, cellClass: R, headerClass: RH },
    {
      field: 'salesAmount',
      headerName: '销售额',
      width: 120,
      cellClass: R,
      headerClass: RH,
      cellRenderer: (p: ICellRendererParams<SalesReportRow, string>) => (
        <Typography.Text strong>{money(p.value)}</Typography.Text>
      ),
    },
    ...(canSeeProfit
      ? ([
          {
            field: 'costAmount',
            headerName: '销售成本',
            width: 120,
            cellClass: R,
            headerClass: RH,
            valueFormatter: (p: ValueFormatterParams<SalesReportRow, string | null>) => money(p.value),
          },
          {
            field: 'grossProfit',
            headerName: '毛利',
            width: 120,
            cellClass: R,
            headerClass: RH,
            cellRenderer: (p: ICellRendererParams<SalesReportRow, string | null>) => (
              <Typography.Text type={p.value != null && isNegMoney(p.value) ? 'danger' : undefined}>
                {money(p.value)}
              </Typography.Text>
            ),
          },
        ] as AgTableColumn<SalesReportRow>[])
      : []),
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>销售报表</Typography.Title>
      <Space style={{ marginBottom: 12 }} wrap>
        <DatePicker.RangePicker
          value={range}
          onChange={(v) => v && v[0] && v[1] && setRange([v[0], v[1]])}
        />
        <Radio.Group
          value={groupBy}
          onChange={(e) => setGroupBy(e.target.value)}
          options={Object.entries(GROUP_LABELS).map(([value, label]) => ({ value, label }))}
          optionType="button"
        />
        <Button icon={<ReloadOutlined />} onClick={() => query.refetch()} />
        {!canSeeProfit && (
          <Typography.Text type="secondary">成本与毛利仅管理员可见</Typography.Text>
        )}
      </Space>
      <AgTable
        rowKey="key"
        persistenceKey="report.sales"
        columns={columns}
        rowData={query.data?.list}
        loading={query.isFetching}
        pagination={{ mode: 'local', pageSize: 20, showTotal: (t) => `共 ${t} 行` }}
      />
    </div>
  );
}
