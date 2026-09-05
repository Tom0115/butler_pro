import { useState } from 'react';
import {
  Button,
  Descriptions,
  Drawer,
  Input,
  Space,
  Table,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { fundApi } from '../../api/fund';
import { FillTable } from '../../components/fill-table';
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

  const columns: ColumnsType<FundBalanceDto> = [
    { title: partyLabel, dataIndex: 'partyName', width: 180, ellipsis: true },
    { title: '期初', dataIndex: 'openingBalance', width: 110, render: money },
    { title: kind === 'receivable' ? '累计销售' : '累计入库', dataIndex: 'accruedTotal', width: 120, render: money },
    { title: '退货冲减', dataIndex: 'returnTotal', width: 110, render: money },
    { title: kind === 'receivable' ? '累计收款' : '累计付款', dataIndex: 'paidTotal', width: 120, render: money },
    {
      title: '余额',
      dataIndex: 'balance',
      width: 130,
      render: (v: string) => (
        <Typography.Text strong style={{ color: isNegMoney(v) ? '#52c41a' : cmpMoney(v, '0') > 0 ? '#cf1322' : undefined }}>
          {money(v)}
        </Typography.Text>
      ),
      defaultSortOrder: 'descend',
      sorter: (a, b) => cmpMoney(a.balance, b.balance),
    },
    {
      title: '操作',
      key: 'actions',
      width: 90,
      render: (_v, record) => (
        <Button type="link" size="small" onClick={() => setDrillId(record.partyId)}>
          往来明细
        </Button>
      ),
    },
  ];

  const flowColumns: ColumnsType<FundFlowDto['flows'][number]> = [
    { title: '日期', dataIndex: 'date', width: 160 },
    { title: '业务', dataIndex: 'kind', width: 90 },
    { title: '单号', dataIndex: 'refNo', width: 150, render: (v) => v ?? '—' },
    { title: '增加', dataIndex: 'increase', width: 100, render: (v: string) => (cmpMoney(v, '0') !== 0 ? money(v) : '—') },
    { title: '减少', dataIndex: 'decrease', width: 100, render: (v: string) => (cmpMoney(v, '0') !== 0 ? money(v) : '—') },
    {
      title: '余额',
      dataIndex: 'balance',
      width: 110,
      render: (v: string) => <Typography.Text strong>{money(v)}</Typography.Text>,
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
      <FillTable
        tableKey={`fund.balance.${kind}`}
        rowKey="partyId"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        pagination={false}
        onRow={(record) => ({ onClick: () => setDrillId(record.partyId), style: { cursor: 'pointer' } })}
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
            <Table
              rowKey={(_, i) => String(i)}
              size="small"
              columns={flowColumns}
              dataSource={flowQuery.data.flows}
              pagination={false}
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
