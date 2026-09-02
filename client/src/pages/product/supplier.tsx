import { useEffect, useState } from 'react';
import {
  App,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Table,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import type { SupplierDto } from '@butler/api-contracts';
import { partnerApi } from '../../api/product';
import { usePermission } from '../../hooks/usePermission';

/** 金额统一两位小数 + 千分位（与商品列表页同款） */
function money(v: number | null | undefined): string {
  if (v == null) return '—';
  return `¥${v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function useDebounced<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return debounced;
}

interface FormValues {
  name: string;
  contact?: string;
  phone?: string;
  address?: string;
  openingBalance?: number;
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
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('create') === '1') {
      setSearchParams({}, { replace: true });
      setEditing({ id: 0 });
    }
    // 仅挂载时执行一次（跳转参数只需消费一次）
  }, []);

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
        openingBalance: values.openingBalance ?? 0,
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

  const columns: ColumnsType<SupplierDto> = [
    { title: '名称', dataIndex: 'name', width: 200, ellipsis: true },
    { title: '联系人', dataIndex: 'contact', width: 100, render: (v) => v ?? '—' },
    { title: '电话', dataIndex: 'phone', width: 130, render: (v) => v ?? '—' },
    { title: '地址', dataIndex: 'address', ellipsis: true, render: (v) => v ?? '—' },
    {
      title: '期初应付',
      dataIndex: 'openingBalance',
      width: 120,
      render: (v: number) => money(v),
    },
    { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v) => v ?? '—' },
    { title: '创建时间', dataIndex: 'createdAt', width: 170 },
    ...(canManage
      ? [
          {
            title: '操作',
            key: 'actions',
            width: 130,
            render: (_: unknown, record: SupplierDto) => (
              <>
                <Button type="link" size="small" onClick={() => setEditing({ id: record.id })}>
                  编辑
                </Button>
                <Popconfirm
                  title="删除后不可恢复，确认删除该供应商？"
                  onConfirm={() => deleteMut.mutate(record.id)}
                >
                  <Button type="link" size="small" danger>
                    删除
                  </Button>
                </Popconfirm>
              </>
            ),
          },
        ]
      : []),
  ];

  return (
    <div>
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

      <Table
        rowKey="id"
        columns={columns}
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
            <InputNumber min={-99999999} max={99999999} precision={2} style={{ width: 180 }} />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} maxLength={200} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
