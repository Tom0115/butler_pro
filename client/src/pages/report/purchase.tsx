import { useState } from 'react';
import { Button, DatePicker, Space, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import type { PurchaseReportRow } from '@butler/api-contracts';
import { reportApi } from '../../api/report';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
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

  const R = 'ag-right-aligned-cell';
  const RH = 'ag-right-aligned-header';
  const columns: AgTableColumn<PurchaseReportRow>[] = [
    { field: 'supplierName', headerName: '供应商', flex: 1, minWidth: 160, tooltipField: 'supplierName' },
    { field: 'orderCount', headerName: '采购单数', width: 100, cellClass: R, headerClass: RH },
    {
      field: 'orderAmount',
      headerName: '订购金额',
      width: 130,
      cellClass: R,
      headerClass: RH,
      cellRenderer: (p: ICellRendererParams<PurchaseReportRow, string>) => (
        <Typography.Text strong>{money(p.value)}</Typography.Text>
      ),
    },
    {
      field: 'receiptAmount',
      headerName: '已入库金额',
      width: 130,
      cellClass: R,
      headerClass: RH,
      valueFormatter: (p) => money(p.value),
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
      <AgTable
        rowKey="supplierId"
        persistenceKey="report.purchase"
        columns={columns}
        rowData={query.data?.list}
        loading={query.isFetching}
        pagination={{ mode: 'local', pageSize: 20 }}
      />
    </div>
  );
}
