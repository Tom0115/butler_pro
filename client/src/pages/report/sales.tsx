import { useState } from 'react';
import { Button, DatePicker, Radio, Space, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import type { SalesReportRow } from '@butler/api-contracts';
import { reportApi } from '../../api/report';
import { money } from '../../utils/format';
import { isNegMoney } from '../../utils/money';
import { usePermission } from '../../hooks/usePermission';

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

  const columns: ColumnsType<SalesReportRow> = [
    {
      title: GROUP_LABELS[groupBy],
      dataIndex: 'key',
      ellipsis: true,
      render: (v: string) => (groupBy === 'paymentMethod' ? paymentName(v) : v),
    },
    { title: '销售单数', dataIndex: 'orderCount', width: 100, align: 'right' },
    {
      title: '销售额',
      dataIndex: 'salesAmount',
      width: 120,
      align: 'right' as const,
      render: (v) => <Typography.Text strong>{money(v)}</Typography.Text>,
    },
    ...(canSeeProfit
      ? [
          { title: '销售成本', dataIndex: 'costAmount', width: 120, align: 'right' as const, render: (v: string | null) => money(v) },
          {
            title: '毛利',
            dataIndex: 'grossProfit',
            width: 120,
            align: 'right' as const,
            render: (v: string | null) => (
              <Typography.Text type={v != null && isNegMoney(v) ? 'danger' : undefined}>{money(v)}</Typography.Text>
            ),
          },
        ]
      : []),
  ];

  return (
    <div>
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
      <Table
        rowKey="key"
        columns={columns}
        dataSource={query.data?.list ?? []}
        loading={query.isFetching}
        pagination={{ pageSize: 20, showSizeChanger: false, showTotal: (t) => `共 ${t} 行` }}
      />
    </div>
  );
}

function paymentName(v: string): string {
  return { cash: '现金', wechat: '微信', alipay: '支付宝', bank: '银行转账', credit: '赊账' }[v] ?? v;
}
