import { useState } from 'react';
import {
  Button,
  Descriptions,
  Drawer,
  Input,
  Space,
  Typography,
} from 'antd';
import type { ICellRendererParams, RowClickedEvent } from 'ag-grid-community';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { fundApi } from '../../api/fund';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
import type { FundBalanceDto, FundFlowDto } from '@butler/api-contracts';
import { useDebounced } from '../../hooks/use-debounced';
import { money } from '../../utils/format';
import { cmpMoney, isNegMoney } from '../../utils/money';

/**
 * 应收/应付账款共享页（3.5 / E1）：余额 = 期初 + 累计发生 − 退货 − 累计收付，实时推导。
 * 负余额 = 预付/多收（绿色）。行点击下钻往来流水（滚动余额）。
 */
export function FundBalancePage({ kind }: { kind: 'receivable' | 'payable' }) {
  const title = kind === 'receivable' ? '应收账款' : '应付账款';
  const partyLabel = kind === 'receivable' ? '客户' : '供应商';
  const [keyword, setKeyword] = useState('');
  const debounced = useDebounced(keyword);
  const [drillId, setDrillId] = useState<number | null>(null);

  const listQuery = useQuery({
    queryKey: ['fund', kind, 'list', debounced],
    queryFn: () =>
      kind === 'receivable'
        ? fundApi.receivableList({ keyword: debounced || undefined })
        : fundApi.payableList({ keyword: debounced || undefined }),
  });

  const flowQuery = useQuery({
    queryKey: ['fund', kind, 'flow', drillId],
    queryFn: () =>
      kind === 'receivable'
        ? fundApi.receivableFlow({ customerId: drillId! })
        : fundApi.payableFlow({ supplierId: drillId! }),
    enabled: drillId != null,
  });

  const columns: AgTableColumn<FundBalanceDto>[] = [
    { field: 'partyName', headerName: partyLabel, width: 180, tooltipField: 'partyName' },
    { field: 'openingBalance', headerName: '期初', width: 110, valueFormatter: (p) => money(p.value) },
    {
      field: 'accruedTotal',
      headerName: kind === 'receivable' ? '累计销售' : '累计入库',
      width: 120,
      valueFormatter: (p) => money(p.value),
    },
    { field: 'returnTotal', headerName: '退货冲减', width: 110, valueFormatter: (p) => money(p.value) },
    {
      field: 'paidTotal',
      headerName: kind === 'receivable' ? '累计收款' : '累计付款',
      width: 120,
      valueFormatter: (p) => money(p.value),
    },
    {
      field: 'balance',
      headerName: '余额',
      width: 130,
      // 全量数据（无服务端分页），客户端排序安全
      sortable: true,
      sort: 'desc',
      comparator: (a, b) => cmpMoney(a, b),
      cellRenderer: (p: ICellRendererParams<FundBalanceDto, string>) => (
        <Typography.Text strong style={{ color: isNegMoney(p.value) ? '#52c41a' : cmpMoney(p.value, '0') > 0 ? '#cf1322' : undefined }}>
          {money(p.value)}
        </Typography.Text>
      ),
    },
    {
      colId: 'actions',
      headerName: '操作',
      width: 90,
      pinned: 'right',
      cellRenderer: (p: ICellRendererParams<FundBalanceDto>) => (
        <Button type="link" size="small" onClick={() => p.data && setDrillId(p.data.partyId)}>
          往来明细
        </Button>
      ),
    },
  ];

  const flowColumns: AgTableColumn<FundFlowDto['flows'][number]>[] = [
    { field: 'date', headerName: '日期', width: 160 },
    { field: 'kind', headerName: '业务', width: 90 },
    { field: 'refNo', headerName: '单号', width: 150, valueFormatter: (p) => p.value ?? '—' },
    {
      field: 'increase',
      headerName: '增加',
      width: 100,
      valueFormatter: (p) => (cmpMoney(p.value, '0') !== 0 ? money(p.value) : '—'),
    },
    {
      field: 'decrease',
      headerName: '减少',
      width: 100,
      valueFormatter: (p) => (cmpMoney(p.value, '0') !== 0 ? money(p.value) : '—'),
    },
    {
      field: 'balance',
      headerName: '余额',
      width: 110,
      cellRenderer: (p: ICellRendererParams<FundFlowDto['flows'][number], string>) => (
        <Typography.Text strong>{money(p.value)}</Typography.Text>
      ),
    },
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>{title}</Typography.Title>
      <Space style={{ marginBottom: 12 }}>
        <Input
          placeholder={`${partyLabel}名称`}
          style={{ width: 220 }}
          allowClear
          value={keyword}
          onChange={(e) => setKeyword(e.target.value || '')}
        />
        <Button icon={<ReloadOutlined />} onClick={() => listQuery.refetch()} />
      </Space>
      <AgTable
        rowKey="partyId"
        persistenceKey={`fund.balance.${kind}`}
        columns={columns}
        rowData={listQuery.data?.list}
        loading={listQuery.isFetching}
        gridOptions={{
          onRowClicked: (e: RowClickedEvent<FundBalanceDto>) => e.data && setDrillId(e.data.partyId),
          getRowStyle: () => ({ cursor: 'pointer' }),
        }}
      />

      <Drawer
        title={`${title} · 往来明细`}
        width={760}
        open={drillId != null}
        onClose={() => setDrillId(null)}
      >
        {flowQuery.data && (
          <>
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="期初余额">{money(flowQuery.data.openingBalance)}</Descriptions.Item>
            </Descriptions>
            <AgTable<FundFlowDto['flows'][number]>
              rowKey={(r) => `${r.date}-${r.kind}-${r.refNo ?? ''}-${r.increase}-${r.decrease}`}
              size="small"
              gridOptions={{ domLayout: 'autoHeight' }}
              columns={flowColumns}
              rowData={flowQuery.data.flows}
            />
            <div style={{ marginTop: 12, textAlign: 'right' }}>
              <Typography.Text strong style={{ fontSize: 15 }}>
                期末余额：{money(flowQuery.data.closingBalance)}
              </Typography.Text>
            </div>
          </>
        )}
      </Drawer>
    </div>
  );
}
