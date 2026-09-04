import { useState } from 'react';
import {
  App,
  Button,
  Select,
  Cascader,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  STOCKTAKE_STATUS_NAMES,
  type StocktakeDto,
  type StocktakeStatus,
} from '@butler/api-contracts';
import { stocktakeApi } from '../../api/inventory';
import { catalogApi } from '../../api/product';
import { money } from '../../utils/format';
import { cmpMoney, subText } from '../../utils/money';
import { usePermission } from '../../hooks/usePermission';

const STATUS_COLOR: Record<StocktakeStatus, string> = {
  draft: 'orange',
  confirmed: 'green',
  cancelled: 'default',
};

/** 库存盘点（3.4/A8）：生成快照 → 录实盘 → 确认调库存（确认=管理员） */
export default function StocktakePage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canStocktake = has('inventory.stocktake');
  const canAdjust = has('inventory.adjust');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm] = Form.useForm();
  const [editRows, setEditRows] = useState<Record<number, string>>({});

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

  const categoryQuery = useQuery({
    queryKey: ['catalog', 'category', 'stocktake'],
    queryFn: () => catalogApi.categoryTree({}),
    enabled: createOpen,
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['inventory'] });
    queryClient.invalidateQueries({ queryKey: ['product'] });
  };

  const createMut = useMutation({
    mutationFn: (values: { scope: 'all' | 'category'; categoryId?: number; remark?: string }) =>
      stocktakeApi.stocktakeCreate({
        scope: values.scope,
        categoryId: values.scope === 'category' ? values.categoryId : undefined,
        remark: values.remark?.trim() || null,
      }),
    onSuccess: ({ stocktakeNo }) => {
      message.success(`盘点单已生成（${stocktakeNo}）`);
      setCreateOpen(false);
      invalidate();
    },
  });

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
      width: 90,
      render: (_: unknown, record: Omit<StocktakeDto, 'items'>) => (
        <Button type="link" size="small" onClick={() => setDetailId(record.id)}>
          打开
        </Button>
      ),
    },
  ];

  return (
    <div>
      <Typography.Title level={4}>库存盘点</Typography.Title>
      <Space style={{ marginBottom: 12 }}>
        <Button icon={<ReloadOutlined />} onClick={() => listQuery.refetch()} />
        {canStocktake && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreateOpen(true)}>
            新建盘点单
          </Button>
        )}
      </Space>

      <Table
        rowKey="id"
        columns={listColumns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        pagination={{
          current: page,
          pageSize,
          total: listQuery.data?.total ?? 0,
          showSizeChanger: true,
          showTotal: (t) => `共 ${t} 条`,
          onChange: (p, ps) => {
            setPage(p);
            setPageSize(ps);
          },
        }}
      />

      <Modal
        title="新建盘点单"
        open={createOpen}
        onCancel={() => setCreateOpen(false)}
        confirmLoading={createMut.isPending}
        onOk={() => createForm.submit()}
      >
        <Form
          form={createForm}
          layout="vertical"
          initialValues={{ scope: 'all' }}
          onFinish={(v: { scope: 'all' | 'category'; categoryId?: number; remark?: string }) =>
            createMut.mutate({
              scope: v.scope,
              categoryId: v.categoryId,
              remark: v.remark,
            })
          }
        >
          <Form.Item name="scope" label="盘点范围">
            <Select
              options={[
                { value: 'all', label: '全部启用商品' },
                { value: 'category', label: '按分类' },
              ]}
              onChange={() => createForm.setFieldValue('categoryId', undefined)}
            />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.scope !== b.scope}>
            {() =>
              createForm.getFieldValue('scope') === 'category' ? (
                <Form.Item
                  name="categoryId"
                  label="盘点分类"
                  rules={[{ required: true, message: '请选择分类' }]}
                >
                  <Cascader
                    placeholder="选择分类"
                    changeOnSelect
                    options={(categoryQuery.data?.list ?? []).map((cat) => ({
                      value: cat.id,
                      label: cat.name,
                      children: cat.children.length
                        ? cat.children.map((c) => ({ value: c.id, label: c.name }))
                        : undefined,
                    }))}
                  />
                </Form.Item>
              ) : null
            }
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input maxLength={500} placeholder="如：月末盘点" />
          </Form.Item>
        </Form>
        <Typography.Text type="secondary">
          生成时快照当前账面数；期间发生出入库的，确认时按最新账面重算差异。
        </Typography.Text>
      </Modal>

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

/** 盘点明细表（draft 且有权限时可编辑实盘数） */
function StocktakeItemsTable({
  detail,
  canEdit,
  editRows,
  setEditRows,
}: {
  detail: StocktakeDto;
  canEdit: boolean;
  editRows: Record<number, string>;
  setEditRows: (v: Record<number, string>) => void;
}) {
  const columns: ColumnsType<NonNullable<StocktakeDto['items']>[number]> = [
    { title: '商品', dataIndex: 'productName', ellipsis: true },
    { title: '编码', dataIndex: 'productCode', width: 70 },
    { title: '单位', dataIndex: 'unitName', width: 55, render: (v) => v ?? '—' },
    { title: '账面数', dataIndex: 'bookQty', width: 80 },
    {
      title: '实盘数',
      dataIndex: 'actualQty',
      width: 120,
      render: (v: string | null, record) =>
        canEdit ? (
          <InputNumber
            stringMode
            min="0"
            precision={2}
            value={editRows[record.id] ?? v ?? undefined}
            onChange={(val) => setEditRows({ ...editRows, [record.id]: val ?? '0' })}
            style={{ width: 100 }}
          />
        ) : (
          v ?? '未盘'
        ),
    },
    {
      title: '差异',
      dataIndex: 'diffQty',
      width: 80,
      render: (v: string | null, record) => {
        const d = v ?? (editRows[record.id] != null ? subText(editRows[record.id], record.bookQty) : null);
        if (d == null) return '—';
        return (
          <Typography.Text type={cmpMoney(d, '0') > 0 ? 'warning' : cmpMoney(d, '0') < 0 ? 'danger' : undefined}>
            {cmpMoney(d, '0') > 0 ? `+${money(d).slice(1)}` : money(d)}
          </Typography.Text>
        );
      },
    },
  ];
  return <Table rowKey="id" size="small" columns={columns} dataSource={detail.items ?? []} pagination={false} />;
}
