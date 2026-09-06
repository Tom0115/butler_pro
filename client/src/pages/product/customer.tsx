import { useEffect, useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Popconfirm, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CustomerDto } from '@butler/api-contracts';
import { partnerApi } from '../../api/partner';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
import { usePermission } from '../../hooks/use-permission';
import { useDebounced } from '../../hooks/use-debounced';
import { useQuickCreateParam } from '../../hooks/use-quick-create';
import { money } from '../../utils/format';

interface FormValues {
  name: string;
  phone?: string;
  openingBalance?: string;
  remark?: string;
}

/** 客户管理（REQUIREMENTS 3.1/5.7）：名称唯一保存时直接拦截；散客不建档（M4 开单时 customer_id 空 = 散客） */
export default function CustomerPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canManage = has('product.manage');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword);

  const listQuery = useQuery({
    queryKey: ['partner', 'customer', 'list', { page, pageSize, keyword: debouncedKeyword }],
    queryFn: () =>
      partnerApi.customerList({
        page,
        pageSize,
        keyword: debouncedKeyword || undefined,
      }),
    placeholderData: (prev) => prev,
  });

  const [editing, setEditing] = useState<{ id: number } | null>(null);
  const [form] = Form.useForm<FormValues>();

  // 菜单"新增客户"快捷入口（/product/customer/create 重定向带 ?create=1）：进入即开新建弹窗
  useQuickCreateParam(() => setEditing({ id: 0 }));

  // 打开时 resetFields 清残留再灌值（防回显串值，见 3b308db 提交教训）
  useEffect(() => {
    if (!editing) return;
    form.resetFields();
    if (editing.id !== 0) {
      const row = listQuery.data?.list.find((r) => r.id === editing.id);
      if (row) {
        form.setFieldsValue({
          name: row.name,
          phone: row.phone ?? undefined,
          openingBalance: row.openingBalance,
          remark: row.remark ?? undefined,
        });
      }
    }
  }, [editing, form, listQuery.data]);

  const saveMut = useMutation({
    mutationFn: (values: FormValues) => {
      const body = {
        name: values.name.trim(),
        phone: values.phone?.trim() || null,
        openingBalance: values.openingBalance ?? '0',
        remark: values.remark?.trim() || null,
      };
      return editing?.id
        ? partnerApi.customerUpdate({ id: editing.id, ...body })
        : partnerApi.customerCreate(body);
    },
    onSuccess: () => {
      message.success('保存成功');
      setEditing(null);
      queryClient.invalidateQueries({ queryKey: ['partner', 'customer'] });
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) => partnerApi.customerDelete({ id }),
    onSuccess: () => {
      message.success('删除成功');
      queryClient.invalidateQueries({ queryKey: ['partner', 'customer'] });
    },
  });

  const columns: AgTableColumn<CustomerDto>[] = [
    { field: 'name', headerName: '名称', width: 220, tooltipField: 'name' },
    { field: 'phone', headerName: '电话', width: 140, valueFormatter: (p) => p.value ?? '—' },
    {
      field: 'openingBalance',
      headerName: '期初应收',
      width: 120,
      valueFormatter: (p) => money(p.value),
    },
    {
      field: 'remark',
      headerName: '备注',
      flex: 1,
      minWidth: 120,
      tooltipField: 'remark',
      valueFormatter: (p) => p.value ?? '—',
    },
    { field: 'createdAt', headerName: '创建时间', width: 170 },
    ...(canManage
      ? [
          {
            colId: 'actions',
            headerName: '操作',
            width: 130,
            pinned: 'right' as const,
            cellRenderer: (p: ICellRendererParams<CustomerDto>) => {
              const row = p.data;
              if (!row) return null;
              return (
                <>
                  <Button type="link" size="small" onClick={() => setEditing({ id: row.id })}>
                    编辑
                  </Button>
                  <Popconfirm
                    title="删除后不可恢复，确认删除该客户？"
                    onConfirm={() => deleteMut.mutate(row.id)}
                  >
                    <Button type="link" size="small" danger>
                      删除
                    </Button>
                  </Popconfirm>
                </>
              );
            },
          },
        ]
      : []),
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>客户管理</Typography.Title>
      <div style={{ marginBottom: 16, display: 'flex', gap: 8 }}>
        <Input.Search
          placeholder="名称 / 电话"
          style={{ width: 240 }}
          allowClear
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value);
            setPage(1);
          }}
        />
        <Button icon={<ReloadOutlined />} onClick={() => listQuery.refetch()} />
        {canManage && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({ id: 0 })}>
            新增客户
          </Button>
        )}
      </div>

      <AgTable
        rowKey="id"
        persistenceKey="product.customer"
        columns={columns}
        rowData={listQuery.data?.list}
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
        title={editing?.id ? '编辑客户' : '新增客户'}
        open={!!editing}
        onCancel={() => setEditing(null)}
        confirmLoading={saveMut.isPending}
        onOk={() => form.submit()}
      >
        <Form form={form} layout="vertical" onFinish={(v) => saveMut.mutate(v)}>
          <Form.Item name="name" label="客户名称" rules={[{ required: true, message: '请输入客户名称' }]}>
            <Input maxLength={100} placeholder="重名会被拦截" />
          </Form.Item>
          <Form.Item name="phone" label="电话">
            <Input maxLength={20} />
          </Form.Item>
          <Form.Item
            name="openingBalance"
            label="期初应收"
            tooltip="上线时的历史欠款；正数 = 他欠我"
          >
            <InputNumber stringMode min={-99999999} max={99999999} precision={2} style={{ width: 180 }} />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} maxLength={200} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
