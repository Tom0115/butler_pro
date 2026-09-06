import { useState } from 'react';
import { Button, DatePicker, Space, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import dayjs, { type Dayjs } from 'dayjs';
import type { InventorySummaryRow } from '@butler/api-contracts';
import { reportApi } from '../../api/report';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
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

  const R = 'ag-right-aligned-cell';
  const RH = 'ag-right-aligned-header';
  const columns: AgTableColumn<InventorySummaryRow>[] = [
    { field: 'productCode', headerName: '编码', width: 80 },
    { field: 'productName', headerName: '商品', flex: 1, minWidth: 140, tooltipField: 'productName' },
    { field: 'unitName', headerName: '单位', width: 60, valueFormatter: (p) => p.value ?? '—' },
    { field: 'openingQty', headerName: '期初数量', width: 90, cellClass: R, headerClass: RH },
    { field: 'openingAmount', headerName: '期初金额', width: 110, cellClass: R, headerClass: RH, valueFormatter: (p) => money(p.value) },
    { field: 'purchaseIn', headerName: '采购入库', width: 90, cellClass: R, headerClass: RH },
    { field: 'saleOut', headerName: '销售出库', width: 90, cellClass: R, headerClass: RH },
    { field: 'returnNet', headerName: '退货净额', width: 90, cellClass: R, headerClass: RH },
    { field: 'adjustNet', headerName: '调整盘盈亏', width: 100, cellClass: R, headerClass: RH },
    {
      field: 'closingQty',
      headerName: '期末数量',
      width: 90,
      cellClass: R,
      headerClass: RH,
      cellRenderer: (p: ICellRendererParams<InventorySummaryRow, string>) => (
        <Typography.Text strong>{p.value}</Typography.Text>
      ),
    },
    {
      field: 'closingAmount',
      headerName: '期末金额',
      width: 110,
      cellClass: R,
      headerClass: RH,
      cellRenderer: (p: ICellRendererParams<InventorySummaryRow, string>) => (
        <Typography.Text strong>{money(p.value)}</Typography.Text>
      ),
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
      <AgTable
        rowKey="productId"
        persistenceKey="report.inventory-summary"
        size="small"
        columns={columns}
        rowData={query.data?.list}
        loading={query.isFetching}
        pagination={{ mode: 'local', pageSize: 20 }}
      />
    </div>
  );
}
