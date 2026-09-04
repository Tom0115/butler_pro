import { useState } from 'react';
import {
  App,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { MinusCircleOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  PURCHASE_ORDER_STATUS,
  type PurchaseReturnDto,
} from '@butler/api-contracts';
import { purchaseApi, purchaseReturnApi } from '../../api/purchase';
import { partnerApi, productApi } from '../../api/product';
import { useDebounced } from '../../hooks/use-debounced';
import { money } from '../../utils/format';
import { lineAmountText, sumText } from '../../utils/money';
import { usePermission } from '../../hooks/usePermission';

/**
 * 采购退货（3.2 / A7）：列表 + 新建弹窗。
 * 确认即生效：库存减少（按当前均价扣成本，不重算均价）；应付冲减 M5 由流水推导体现。
 * 作废（管理员）：库存反向回滚。
 */

interface ReturnItemRow {
  productId?: number;
  qty?: string;
  unitPrice?: string;
}

export default function PurchaseReturnPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canManage = has('purchase.manage');
  const canVoid = has('sale.void');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword);

  const listQuery = useQuery({
    queryKey: ['purchase', 'return', 'list', { page, pageSize, keyword: debouncedKeyword }],
    queryFn: () =>
      purchaseReturnApi.purchaseReturnList({ page, pageSize, keyword: debouncedKeyword || undefined }),
    placeholderData: (prev) => prev,
  });

  // 新建弹窗
  const [open, setOpen] = useState(false);
  const [form] = Form.useForm();
  const [productSearch, setProductSearch] = useState('');
  const debouncedProductSearch = useDebounced(productSearch, 300);

  const supplierQuery = useQuery({
    queryKey: ['partner', 'supplier', 'options'],
    queryFn: () => partnerApi.supplierList({ page: 1, pageSize: 100 }),
    enabled: open,
  });
  const productQuery = useQuery({
    queryKey: ['product', 'options', debouncedProductSearch],
    queryFn: () =>
      productApi.productList({
        page: 1,
        pageSize: 20,
        keywords: debouncedProductSearch || undefined,
      }),
    enabled: open,
  });
  // 关联采购单下拉（全部单，选带出商品与原价）
  const poQuery = useQuery({
    queryKey: ['purchase', 'list', 'options'],
    queryFn: () => purchaseApi.purchaseList({ page: 1, pageSize: 50 }),
    enabled: open,
  });

  const rows = (Form.useWatch('items', form) ?? []) as ReturnItemRow[];
  const totalPreview = sumText(...rows.map((r) => lineAmountText(r.unitPrice ?? '0', r.qty ?? '0')));

  const productOptions = (productQuery.data?.list ?? []).map((p) => ({
    value: p.id,
    label: `${p.code} ${p.name}${p.spec ? ` ${p.spec}` : ''}`,
  }));

  /** 关联采购单变化：带出该单商品与原订购单价（qty 留空手填） */
  function onPickPo(poId: number | null | undefined) {
    if (poId == null) return;
    purchaseApi
      .purchaseDetail({ id: poId })
      .then((d) => {
        form.setFieldsValue({
          items: (d.items ?? []).map((it) => ({ productId: it.productId, unitPrice: it.unitPrice })),
        });
      })
      .catch(() => undefined);
  }

  const createMut = useMutation({
    mutationFn: (values: {
      supplierId: number;
      purchaseOrderId?: number | null;
      remark?: string;
      items: ReturnItemRow[];
    }) =>
      purchaseReturnApi.purchaseReturnCreate({
        supplierId: values.supplierId,
        purchaseOrderId: values.purchaseOrderId ?? null,
        remark: values.remark?.trim() || null,
        items: values.items.map((i) => ({
          productId: i.productId!,
          qty: i.qty!,
          unitPrice: i.unitPrice!,
        })),
      }),
    onSuccess: ({ returnNo }) => {
      message.success(`退货成功（${returnNo}）`);
      setOpen(false);
      form.resetFields();
      queryClient.invalidateQueries({ queryKey: ['purchase'] });
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  const cancelMut = useMutation({
    mutationFn: (id: number) => purchaseReturnApi.purchaseReturnCancel({ id }),
    onSuccess: () => {
      message.success('已作废（库存已回滚）');
      queryClient.invalidateQueries({ queryKey: ['purchase'] });
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  const columns: ColumnsType<PurchaseReturnDto> = [
    { title: '退货单号', dataIndex: 'returnNo', width: 160 },
    { title: '供应商', dataIndex: 'supplierName', width: 160, ellipsis: true },
    {
      title: '关联采购单',
      dataIndex: 'purchaseOrderNo',
      width: 150,
      render: (v) => v ?? '—',
    },
    { title: '金额', dataIndex: 'totalAmount', width: 110, render: money },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (v: PurchaseReturnDto['status']) =>
        v === 'completed' ? <Tag color="red">已退货</Tag> : <Tag>已作废</Tag>,
    },
    { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v) => v ?? '—' },
    { title: '经办人', dataIndex: 'creatorName', width: 90 },
    { title: '时间', dataIndex: 'createdAt', width: 160 },
    ...(canVoid
      ? [
          {
            title: '操作',
            key: 'actions',
            width: 90,
            render: (_: unknown, record: PurchaseReturnDto) =>
              record.canCancel ? (
                <Popconfirm
                  title="作废将回滚库存，确认？"
                  onConfirm={() => cancelMut.mutate(record.id)}
                >
                  <Button type="link" size="small" danger>
                    作废
                  </Button>
                </Popconfirm>
              ) : (
                <Typography.Text type="secondary">已作废</Typography.Text>
              ),
          },
        ]
      : []),
  ];

  return (
    <div>
      <Typography.Title level={4}>采购退货</Typography.Title>
      <div style={{ marginBottom: 16, display: 'flex', gap: 8 }}>
        <Input.Search
          placeholder="退货单号 / 供应商"
          style={{ width: 220 }}
          allowClear
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value);
            setPage(1);
          }}
        />
        <Button icon={<ReloadOutlined />} onClick={() => listQuery.refetch()} />
        {canManage && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
            新增退货
          </Button>
        )}
      </div>

      <Table
        rowKey="id"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        scroll={{ x: 1000 }}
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
        title="新增采购退货"
        width={820}
        open={open}
        onCancel={() => setOpen(false)}
        confirmLoading={createMut.isPending}
        onOk={() => form.submit()}
        okText="确认退货"
      >
        <Form form={form} layout="vertical" initialValues={{ items: [{}] }} onFinish={(v) => createMut.mutate(v)}>
          <Space size={16} wrap>
            <Form.Item
              name="supplierId"
              label="供应商"
              rules={[{ required: true, message: '请选择供应商' }]}
              style={{ minWidth: 240 }}
            >
              <Select
                showSearch
                optionFilterProp="label"
                placeholder="选择供应商"
                options={(supplierQuery.data?.list ?? []).map((s) => ({ value: s.id, label: s.name }))}
              />
            </Form.Item>
            <Form.Item name="purchaseOrderId" label="关联采购单（可选，带出商品与原价）">
              <Select
                showSearch
                optionFilterProp="label"
                allowClear
                placeholder="选择原采购单"
                style={{ minWidth: 220 }}
                options={(poQuery.data?.list ?? [])
                  .filter((o) => o.status !== PURCHASE_ORDER_STATUS.CANCELLED)
                  .map((o) => ({ value: o.id, label: `${o.orderNo}（${o.supplierName}）` }))}
                onChange={onPickPo}
                loading={poQuery.isFetching}
              />
            </Form.Item>
            <Form.Item name="remark" label="备注">
              <Input maxLength={500} style={{ width: 180 }} placeholder="选填" />
            </Form.Item>
          </Space>

          <Form.List name="items">
            {(fields, { add, remove }) => (
              <>
                {fields.map((field) => (
                  <Space key={field.key} align="baseline" style={{ display: 'flex', marginBottom: 8 }}>
                    <Form.Item
                      name={[field.name, 'productId']}
                      rules={[{ required: true, message: '请选择商品' }]}
                      style={{ minWidth: 320, marginBottom: 0 }}
                    >
                      <Select
                        showSearch
                        filterOption={false}
                        placeholder="输入编码/名称/拼音搜索商品"
                        onSearch={setProductSearch}
                        options={productOptions}
                        loading={productQuery.isFetching}
                      />
                    </Form.Item>
                    <Form.Item
                      name={[field.name, 'qty']}
                      rules={[{ required: true, message: '数量' }]}
                      style={{ marginBottom: 0 }}
                    >
                      <InputNumber stringMode min="0.01" precision={2} placeholder="退货数量" style={{ width: 110 }} />
                    </Form.Item>
                    <Form.Item
                      name={[field.name, 'unitPrice']}
                      rules={[{ required: true, message: '单价' }]}
                      style={{ marginBottom: 0 }}
                    >
                      <InputNumber stringMode min="0" precision={2} placeholder="退货单价" style={{ width: 110 }} />
                    </Form.Item>
                    <Typography.Text type="secondary" style={{ width: 90, display: 'inline-block' }}>
                      {money(lineAmountText(rows[field.name]?.unitPrice ?? '0', rows[field.name]?.qty ?? '0'))}
                    </Typography.Text>
                    <MinusCircleOutlined
                      style={{ color: '#999' }}
                      onClick={() => (fields.length > 1 ? remove(field.name) : message.warning('至少保留一条明细'))}
                    />
                  </Space>
                ))}
                <Button type="dashed" icon={<PlusOutlined />} onClick={() => add()} block>
                  添加商品行
                </Button>
              </>
            )}
          </Form.List>
          <div style={{ marginTop: 12, textAlign: 'right' }}>
            <Typography.Text strong>合计（预览）：{money(totalPreview)}</Typography.Text>
            <Typography.Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
              以保存后为准；退货成本按当前均价扣减
            </Typography.Text>
          </div>
        </Form>
      </Modal>
    </div>
  );
}
