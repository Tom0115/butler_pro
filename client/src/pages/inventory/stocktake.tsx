import { useState } from 'react';
import { App, Button, Drawer, Modal, Space, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import {
  STOCKTAKE_STATUS_NAMES,
  type StocktakeDto,
  type StocktakeStatus,
} from '@butler/api-contracts';
import { stocktakeApi } from '../../api/inventory';
import { FillTable } from '../../components/fill-table';
import { usePagination } from '../../hooks/use-pagination';
import { usePermission } from '../../hooks/use-permission';
import { money } from '../../utils/format';
import { StocktakeCreateModal } from './stocktake-create-modal';
import { StocktakeItemsTable } from './stocktake-items-table';

const STATUS_COLOR: Record<StocktakeStatus, string> = {
  draft: 'orange',
  confirmed: 'green',
  cancelled: 'default',
};

/** 库存盘点（3.4/A8）：生成快照 → 录实盘 → 确认调库存（确认=管理员） */
export default function StocktakePage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canStocktake = has('inventory.stocktake');
  const canAdjust = has('inventory.adjust');

  const [detailId, setDetailId] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editRows, setEditRows] = useState<Record<number, string>>({});
  const { page, pageSize, pagination } = usePagination();

  const listQuery = useQuery({
    queryKey: ['inventory', 'stocktake', 'list', { page, pageSize }],
    queryFn: () => stocktakeApi.stocktakeList({ page, pageSize }),
    placeholderData: (prev) => prev,
  });

  const detailQuery = useQuery({
    queryKey: ['inventory', 'stocktake', 'detail', detailId],
    queryFn: () => stocktakeApi.stocktakeDetail({ id: detailId! }),
    enabled: detailId != null,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['inventory'] });
    queryClient.invalidateQueries({ queryKey: ['product'] });
  };

  const saveMut = useMutation({
    mutationFn: (args: { id: number; items: Array<{ itemId: number; actualQty: string }> }) =>
      stocktakeApi.stocktakeSaveActual(args),
    onSuccess: () => {
      message.success('实盘已保存');
      invalidate();
      queryClient.invalidateQueries({ queryKey: ['inventory', 'stocktake', 'detail', detailId] });
    },
  });

  const confirmMut = useMutation({
    mutationFn: (id: number) => stocktakeApi.stocktakeConfirm({ id }),
    onSuccess: ({ diffAmount }) => {
      message.success(`盘点已确认，盈亏金额 ${money(diffAmount)}（库存已调整）`);
      invalidate();
      queryClient.invalidateQueries({ queryKey: ['inventory', 'stocktake', 'detail', detailId] });
    },
  });

  const cancelMut = useMutation({
    mutationFn: (id: number) => stocktakeApi.stocktakeCancel({ id }),
    onSuccess: () => {
      message.success('已作废');
      invalidate();
    },
  });

  /** 列表行 = 完整 DTO 去掉 items（仅详情返回） */
  const listColumns: ColumnsType<Omit<StocktakeDto, 'items'>> = [
    { title: '盘点单号', dataIndex: 'stocktakeNo', width: 160 },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (v: StocktakeStatus) => <Tag color={STATUS_COLOR[v]}>{STOCKTAKE_STATUS_NAMES[v]}</Tag>,
    },
    { title: '商品行数', dataIndex: 'itemCount', width: 90 },
    { title: '盈亏金额', dataIndex: 'diffAmount', width: 120, render: (v: string | null) => (v == null ? '—' : money(v)) },
    { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v) => v ?? '—' },
    { title: '经办人', dataIndex: 'operatorName', width: 90 },
    { title: '创建时间', dataIndex: 'createdAt', width: 160 },
    {
      title: '操作',
      key: 'actions',
      width: 130,
      render: (_: unknown, record: Omit<StocktakeDto, 'items'>) => (
        <>
          <Button type="link" size="small" onClick={() => setDetailId(record.id)}>
            打开
          </Button>
          {record.status !== 'cancelled' && (
            <Button type="link" size="small" onClick={() => navigate(`/inventory/stocktake/print/${record.id}`)}>
              打印
            </Button>
          )}
        </>
      ),
    },
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>库存盘点</Typography.Title>
      <Space style={{ marginBottom: 12 }}>
        <Button icon={<ReloadOutlined />} onClick={() => listQuery.refetch()} />
        {canStocktake && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            新建盘点单
          </Button>
        )}
      </Space>

      <FillTable
        tableKey="inventory.stocktake"
        rowKey="id"
        columns={listColumns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />

      <StocktakeCreateModal open={createOpen} onClose={() => setCreateOpen(false)} />

      <Drawer
        title={detailQuery.data ? `盘点单 ${detailQuery.data.stocktakeNo}` : '盘点单'}
        width={760}
        open={detailId != null}
        onClose={() => setDetailId(null)}
        extra={
          detailQuery.data?.canConfirm && canAdjust ? (
            <Space>
              <Button onClick={() => cancelMut.mutate(detailQuery.data!.id)}>作废</Button>
              <Button
                onClick={() => {
                  const items = Object.entries(editRows).map(([itemId, actualQty]) => ({
                    itemId: Number(itemId),
                    actualQty,
                  }));
                  if (items.length === 0) {
                    message.warning('请先录入实盘数量');
                    return;
                  }
                  saveMut.mutate({ id: detailQuery.data!.id, items });
                }}
              >
                保存实盘
              </Button>
              <Button
                type="primary"
                danger
                onClick={() => {
                  Modal.confirm({
                    title: '确认盘点',
                    content: '确认后按最新账面重算差异并调整库存（不可逆），继续？',
                    okText: '确认盘点',
                    onOk: () => confirmMut.mutate(detailQuery.data!.id),
                  });
                }}
              >
                确认盘点
              </Button>
            </Space>
          ) : null
        }
      >
        {detailQuery.data && (
          <>
            <Space style={{ marginBottom: 12 }} wrap>
              <Tag color={STATUS_COLOR[detailQuery.data.status]}>
                {STOCKTAKE_STATUS_NAMES[detailQuery.data.status]}
              </Tag>
              <Typography.Text type="secondary">经办：{detailQuery.data.operatorName}</Typography.Text>
              {detailQuery.data.confirmedByName && (
                <Typography.Text type="secondary">
                  确认人：{detailQuery.data.confirmedByName}（{detailQuery.data.confirmedAt}）
                </Typography.Text>
              )}
              {detailQuery.data.diffAmount != null && (
                <Typography.Text strong>盈亏金额：{money(detailQuery.data.diffAmount)}</Typography.Text>
              )}
            </Space>
            <StocktakeItemsTable
              detail={detailQuery.data}
              canEdit={detailQuery.data.canSave && canStocktake}
              editRows={editRows}
              setEditRows={setEditRows}
            />
          </>
        )}
      </Drawer>
    </div>
  );
}
