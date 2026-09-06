import { useMemo } from 'react';
import { Card, Col, Row, Typography } from 'antd';
import { useNavigate } from 'react-router';
import ReactECharts from 'echarts-for-react';
import { useQuery } from '@tanstack/react-query';
import { reportApi } from '../api/report';
import { AgTable, type AgTableColumn } from '../components/ag-table';
import { money } from '../utils/format';
import { moneyToNumber } from '../utils/money';
import { usePermission } from '../hooks/use-permission';

/** 今日最新销售单行类型（report/dashboard latestOrders 元素） */
interface LatestOrder {
  id: number;
  orderNo: string;
  customerName: string | null;
  totalAmount: string;
  createdAt: string;
}

/** 仪表盘（3.7）：指标卡 + 待办提醒 + 近 30 天销售趋势 + 今日最新销售单（M6） */
export default function DashboardPage() {
  const navigate = useNavigate();
  const { has } = usePermission();
  const canSeeProfit = has('report.profit');

  const dashQuery = useQuery({
    queryKey: ['report', 'dashboard'],
    queryFn: () => reportApi.dashboard({}),
    refetchInterval: 60_000,
  });
  const d = dashQuery.data;

  const trendOption = useMemo(() => {
    if (!d) return {};
    return {
      grid: { left: 50, right: 20, top: 30, bottom: 30 },
      xAxis: { type: 'category', data: d.trend30d.map((t) => t.date.slice(5)) },
      yAxis: { type: 'value' },
      tooltip: { trigger: 'axis' },
      series: [
        {
          type: 'line',
          name: '销售额',
          data: d.trend30d.map((t) => moneyToNumber(t.amount)), // 仅图表展示终点转 number（9.10）
          smooth: true,
          showSymbol: false,
          areaStyle: { opacity: 0.12 },
        },
      ],
    };
  }, [d]);

  const metrics: Array<{ label: string; value: string; path?: string }> = [
    { label: '今日销售额', value: money(d?.todaySales ?? 0), path: '/sale/list' },
    ...(canSeeProfit
      ? [
          { label: '今日毛利', value: money(d?.todayProfit ?? 0) },
          { label: '本月销售额', value: money(d?.monthSales ?? 0) },
          { label: '本月毛利', value: money(d?.monthProfit ?? 0) },
        ]
      : [{ label: '本月销售额', value: money(d?.monthSales ?? 0) }]),
    { label: '今日采购额', value: money(d?.purchaseToday ?? 0), path: '/purchase/list' },
  ];

  const todos: Array<{ label: string; count: number; path: string }> = [
    { label: '待出库销售单', count: d?.pendingDeliveryCount ?? 0, path: '/sale/list' },
    { label: '库存预警商品', count: d?.warningCount ?? 0, path: '/inventory/warning' },
    { label: '在途超期采购单', count: d?.overduePoCount ?? 0, path: '/purchase/list' },
  ];

  const latestColumns: AgTableColumn<LatestOrder>[] = [
    { field: 'orderNo', headerName: '单号', width: 180 },
    {
      field: 'customerName',
      headerName: '客户',
      flex: 1,
      minWidth: 120,
      valueFormatter: (p) => p.value ?? '散客',
    },
    { field: 'totalAmount', headerName: '金额', width: 120, valueFormatter: (p) => money(p.value) },
    { field: 'createdAt', headerName: '出库时间', width: 180 },
  ];

  return (
    <div>
      <Typography.Title level={4}>仪表盘</Typography.Title>

      <Row gutter={[16, 16]}>
        {metrics.map((m) => (
          <Col key={m.label} span={6}>
            <Card size="small" hoverable={!!m.path} onClick={() => m.path && navigate(m.path)}>
              <Typography.Text type="secondary">{m.label}</Typography.Text>
              <div style={{ fontSize: 24, fontWeight: 700 }}>{m.value}</div>
            </Card>
          </Col>
        ))}
      </Row>

      <Row gutter={[16, 16]} style={{ marginTop: 16 }}>
        {todos.map((t) => (
          <Col key={t.label} span={6}>
            <Card size="small" hoverable onClick={() => navigate(t.path)}>
              <Typography.Text type="secondary">{t.label}</Typography.Text>
              <div style={{ fontSize: 22, fontWeight: 700, color: t.count > 0 ? '#fa541c' : '#52c41a' }}>
                {t.count}
              </div>
            </Card>
          </Col>
        ))}
        <Col span={6}>
          <Card size="small" hoverable onClick={() => navigate('/fund/receivable')}>
            <Typography.Text type="secondary">应收账款总额</Typography.Text>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{money(d?.receivableTotal ?? 0)}</div>
            <Typography.Text type="secondary">应付：{money(d?.payableTotal ?? 0)}</Typography.Text>
          </Card>
        </Col>
      </Row>

      <Card size="small" title="近 30 天销售趋势" style={{ marginTop: 16 }}>
        <ReactECharts option={trendOption} style={{ height: 260 }} notMerge />
      </Card>

      <Card size="small" title="今日最新销售单" style={{ marginTop: 16 }}>
        <AgTable<LatestOrder>
          rowKey="id"
          size="small"
          gridOptions={{ domLayout: 'autoHeight' }}
          columns={latestColumns}
          rowData={d?.latestOrders ?? []}
          emptyText="今日暂无出库单"
        />
      </Card>
    </div>
  );
}
