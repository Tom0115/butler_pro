import { useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InventoryAdjustReason, InventoryRecordDto, ProductDto } from '@butler/api-contracts';
import { INVENTORY_ADJUST_REASON_OPTIONS, INVENTORY_BIZ_TYPES } from '@butler/api-contracts';
import { inventoryAdjustApi, inventoryApi } from '../../api/inventory';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
import { useDebounced } from '../../hooks/use-debounced';
import { usePagination } from '../../hooks/use-pagination';
import { usePermission } from '../../hooks/use-permission';
import { ProductSelect } from '../../components/select/product-select';

/**
 * 报损报溢（3.4 库存调整）：管理员手工 ± 数量 + 原因 + 备注，adjust 流水留痕。
 * 列表 = 出入库流水按 adjust 类型过滤（复用 records 端点）。
 */

function AdjustCreateModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm();
  const [picked, setPicked] = useState<ProductDto | undefined>();

  const createMut = useMutation({
    mutationFn: (values: {
      productId: number;
      changeQty: string;
      reason: InventoryAdjustReason;
      remark?: string;
    }) =>
      inventoryAdjustApi.adjustCreate({
        productId: values.productId,
        changeQty: values.changeQty,
        reason: values.reason,
        remark: values.remark?.trim() || null,
      }),
    onSuccess: ({ afterQty }) => {
      message.success(`调整成功，调整后库存 ${afterQty}`);
      onClose();
      form.resetFields();
      setPicked(undefined);
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  return (
    <Modal
      title="报损报溢（库存调整）"
      width={520}
      open={open}
      onCancel={onClose}
      confirmLoading={createMut.isPending}
      onOk={() => form.submit()}
      okText="确认调整"
    >
      <Form form={form} layout="vertical" onFinish={(v) => createMut.mutate(v)}>
        <Form.Item name="productId" label="商品" rules={[{ required: true, message: '请选择商品' }]}>
          <ProductSelect
            enabled={open}
            onPick={setPicked}
            placeholder="输入编码/名称/拼音搜索商品"
            style={{ width: '100%' }}
          />
        </Form.Item>
        {picked?.qty != null && (
          <Typography.Text type="secondary" style={{ display: 'block', marginTop: -16, marginBottom: 12 }}>
            当前库存：{picked.qty}
          </Typography.Text>
        )}
        <Space size={16} align="start">
          <Form.Item
            name="changeQty"
            label="调整数量（负 = 报损 / 正 = 报溢）"
            rules={[
              { required: true, message: '请输入调整数量' },
              {
                validator: (_rule, v?: string) => {
                  if (!v) return Promise.resolve();
                  return /^-?0+(\.0+)?$/.test(v)
                    ? Promise.reject(new Error('调整数量不能为 0'))
                    : Promise.resolve();
                },
              },
            ]}
          >
            <InputNumber stringMode precision={2} placeholder="如 -2 或 5" style={{ width: 160 }} />
          </Form.Item>
          <Form.Item name="reason" label="原因" rules={[{ required: true, message: '请选择原因' }]}>
            <Select options={INVENTORY_ADJUST_REASON_OPTIONS} placeholder="选择原因" style={{ width: 120 }} />
          </Form.Item>
        </Space>
        <Form.Item name="remark" label="备注">
          <Input maxLength={200} placeholder="补充说明（选填）" />
        </Form.Item>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          报损数量超过现有库存会被拦截（禁止负库存）；调整立即生效并记入出入库流水。
        </Typography.Text>
      </Form>
    </Modal>
  );
}

export default function InventoryAdjustPage() {
  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword);
  const { page, pageSize, setPage, pagination } = usePagination();
  const [modalOpen, setModalOpen] = useState(false);
  const perm = usePermission();
  const canAdjust = perm.has('inventory.adjust');

  const listQuery = useQuery({
    queryKey: ['inventory', 'adjust-list', { page, pageSize, keyword: debouncedKeyword }],
    queryFn: () =>
      inventoryApi.recordList({
        page,
        pageSize,
        bizType: INVENTORY_BIZ_TYPES.ADJUST,
        keyword: debouncedKeyword || undefined,
      }),
    placeholderData: (prev) => prev,
  });

  const columns: AgTableColumn<InventoryRecordDto>[] = [
    { field: 'createdAt', headerName: '时间', width: 160 },
    { field: 'productCode', headerName: '商品编码', width: 90 },
    { field: 'productName', headerName: '商品名称', flex: 1, minWidth: 140, tooltipField: 'productName' },
    {
      field: 'changeQty',
      headerName: '调整数量',
      width: 100,
      cellRenderer: (p: ICellRendererParams<InventoryRecordDto, string>) => (
        <Typography.Text type={p.value == null ? 'danger' : p.value.startsWith('-') ? 'danger' : 'success'} strong>
          {p.value == null ? '—' : p.value.startsWith('-') ? p.value : `+${p.value}`}
        </Typography.Text>
      ),
    },
    { field: 'afterQty', headerName: '调整后结存', width: 100 },
    {
      field: 'remark',
      headerName: '原因 / 说明',
      width: 220,
      tooltipField: 'remark',
      valueFormatter: (p) => p.value ?? '—',
    },
    { field: 'operatorName', headerName: '操作人', width: 90, valueFormatter: (p) => p.value ?? '—' },
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>报损报溢</Typography.Title>
      <Space style={{ marginBottom: 12 }} wrap>
        <Input.Search
          placeholder="商品名称 / 编码"
          style={{ width: 200 }}
          allowClear
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value);
            setPage(1);
          }}
        />
        {canAdjust && (
          <Button type="primary" onClick={() => setModalOpen(true)}>
            新增调整
          </Button>
        )}
      </Space>
      <AgTable
        rowKey="id"
        persistenceKey="inventory.adjust"
        columns={columns}
        rowData={listQuery.data?.list}
        loading={listQuery.isFetching}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />
      <AdjustCreateModal open={modalOpen} onClose={() => setModalOpen(false)} />
    </div>
  );
}
