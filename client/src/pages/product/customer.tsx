import { useEffect, useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Popconfirm, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import type { CustomerDto } from '@butler/api-contracts';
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
  phone?: string;
  openingBalance?: number;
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
        openingBalance: values.openingBalance ?? 0,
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

  const columns: ColumnsType<CustomerDto> = [
    { title: '名称', dataIndex: 'name', width: 220, ellipsis: true },
    { title: '电话', dataIndex: 'phone', width: 140, render: (v) => v ?? '—' },
    {
      title: '期初应收',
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
            render: (_: unknown, record: CustomerDto) => (
              <>
                <Button type="link" size="small" onClick={() => setEditing({ id: record.id })}>
                  编辑
                </Button>
                <Popconfirm
                  title="删除后不可恢复，确认删除该客户？"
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
