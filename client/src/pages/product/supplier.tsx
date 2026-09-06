import { useEffect, useState } from 'react';
import {
  App,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Typography,
} from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SupplierDto } from '@butler/api-contracts';
import { partnerApi } from '../../api/partner';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
import { usePermission } from '../../hooks/use-permission';
import { useDebounced } from '../../hooks/use-debounced';
import { useQuickCreateParam } from '../../hooks/use-quick-create';
import { money } from '../../utils/format';

interface FormValues {
  name: string;
  contact?: string;
  phone?: string;
  address?: string;
  openingBalance?: string;
  remark?: string;
}

/** 供应商管理（REQUIREMENTS 3.1/5.7）：名称唯一由后端拦截；期初应付随建档录入（余额页 M5） */
export default function SupplierPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canManage = has('product.manage');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword);

  const listQuery = useQuery({
    queryKey: ['partner', 'supplier', 'list', { page, pageSize, keyword: debouncedKeyword }],
    queryFn: () =>
      partnerApi.supplierList({
        page,
        pageSize,
        keyword: debouncedKeyword || undefined,
      }),
    placeholderData: (prev) => prev,
  });

  const [editing, setEditing] = useState<{ id: number } | null>(null);
  const [form] = Form.useForm<FormValues>();

  // 菜单"新增供应商"快捷入口（/product/supplier/create 重定向带 ?create=1）：进入即开新建弹窗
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
          contact: row.contact ?? undefined,
          phone: row.phone ?? undefined,
          address: row.address ?? undefined,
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
        contact: values.contact?.trim() || null,
        phone: values.phone?.trim() || null,
        address: values.address?.trim() || null,
        openingBalance: values.openingBalance ?? "0",
        remark: values.remark?.trim() || null,
      };
      return editing?.id
        ? partnerApi.supplierUpdate({ id: editing.id, ...body })
        : partnerApi.supplierCreate(body);
    },
    onSuccess: () => {
      message.success('保存成功');
      setEditing(null);
      queryClient.invalidateQueries({ queryKey: ['partner', 'supplier'] });
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) => partnerApi.supplierDelete({ id }),
    onSuccess: () => {
      message.success('删除成功');
      queryClient.invalidateQueries({ queryKey: ['partner', 'supplier'] });
    },
  });

  const columns: AgTableColumn<SupplierDto>[] = [
    { field: 'name', headerName: '名称', width: 200, tooltipField: 'name' },
    { field: 'contact', headerName: '联系人', width: 100, valueFormatter: (p) => p.value ?? '—' },
    { field: 'phone', headerName: '电话', width: 130, valueFormatter: (p) => p.value ?? '—' },
    {
      field: 'address',
      headerName: '地址',
      flex: 1,
      minWidth: 140,
      tooltipField: 'address',
      valueFormatter: (p) => p.value ?? '—',
    },
    {
      field: 'openingBalance',
      headerName: '期初应付',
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
            cellRenderer: (p: ICellRendererParams<SupplierDto>) => {
              const row = p.data;
              if (!row) return null;
              return (
                <>
                  <Button type="link" size="small" onClick={() => setEditing({ id: row.id })}>
                    编辑
                  </Button>
                  <Popconfirm
                    title="删除后不可恢复，确认删除该供应商？"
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
      <Typography.Title level={4}>供应商管理</Typography.Title>
      <div style={{ marginBottom: 16, display: 'flex', gap: 8 }}>
        <Input.Search
          placeholder="名称 / 联系人 / 电话"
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
            新增供应商
          </Button>
        )}
      </div>

      <AgTable
        rowKey="id"
        persistenceKey="product.supplier"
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
        title={editing?.id ? '编辑供应商' : '新增供应商'}
        open={!!editing}
        onCancel={() => setEditing(null)}
        confirmLoading={saveMut.isPending}
        onOk={() => form.submit()}
      >
        <Form form={form} layout="vertical" onFinish={(v) => saveMut.mutate(v)}>
          <Form.Item
            name="name"
            label="供应商名称"
            rules={[{ required: true, message: '请输入供应商名称' }]}
          >
            <Input maxLength={100} placeholder="重名会被拦截" />
          </Form.Item>
          <div style={{ display: 'flex', gap: 12 }}>
            <Form.Item name="contact" label="联系人" style={{ width: '50%' }}>
              <Input maxLength={50} />
            </Form.Item>
            <Form.Item name="phone" label="电话" style={{ width: '50%' }}>
              <Input maxLength={20} />
            </Form.Item>
          </div>
          <Form.Item name="address" label="地址">
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item
            name="openingBalance"
            label="期初应付"
            tooltip="上线时的历史欠款；正数 = 我欠他，负数 = 已预付"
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
