import { useEffect, useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Popconfirm, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CustomerDto, SupplierDto } from '@butler/api-contracts';
import { partnerApi } from '../../api/partner';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
import { usePermission } from '../../hooks/use-permission';
import { useDebounced } from '../../hooks/use-debounced';
import { usePagination } from '../../hooks/use-pagination';
import { useQuickCreateParam } from '../../hooks/use-quick-create';
import { money } from '../../utils/format';

type PartnerRow = SupplierDto | CustomerDto;

/** 供应商独有列（联系人/电话/地址）与客户列（电话）——插入在"名称"与期初列之间 */
const SUPPLIER_MIDDLE_COLUMNS: AgTableColumn<PartnerRow>[] = [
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
];
const CUSTOMER_MIDDLE_COLUMNS: AgTableColumn<PartnerRow>[] = [
  { field: 'phone', headerName: '电话', width: 140, valueFormatter: (p) => p.value ?? '—' },
];

/** 编辑态：id = 0 表示新建 */
type EditingTarget = { id: number };

/** 表单值（两个 kind 的超集，按 kind 取用） */
interface PartnerFormValues {
  name: string;
  contact?: string;
  phone?: string;
  address?: string;
  openingBalance?: string;
  remark?: string;
}

/**
 * 供应商/客户管理共享页（3.1/5.7，kind 分支模式同 fund/balance-page）：
 * 列表 + 搜索 + 分页 + 建档/编辑弹窗 + 删除。名称唯一由后端拦截；
 * 期初应收/应付随建档录入，余额页（M5）按流水实时推导。
 * 菜单"新增"快捷入口（/product/<kind>/create 重定向带 ?create=1）：进入即开新建弹窗。
 */
export function PartnerManagePage({ kind }: { kind: 'supplier' | 'customer' }) {
  const isSupplier = kind === 'supplier';
  const entityLabel = isSupplier ? '供应商' : '客户';
  const balanceLabel = isSupplier ? '期初应付' : '期初应收';
  const balanceTooltip = isSupplier
    ? '上线时的历史欠款；正数 = 我欠他，负数 = 已预付'
    : '上线时的历史欠款；正数 = 他欠我';

  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canManage = has('product.manage');

  const [keyword, setKeyword] = useState('');
  const debouncedKeyword = useDebounced(keyword);
  const { page, pageSize, setPage, pagination } = usePagination();

  const listQuery = useQuery({
    queryKey: ['partner', kind, 'list', { page, pageSize, keyword: debouncedKeyword }],
    queryFn: () =>
      isSupplier
        ? partnerApi.supplierList({ page, pageSize, keyword: debouncedKeyword || undefined })
        : partnerApi.customerList({ page, pageSize, keyword: debouncedKeyword || undefined }),
    placeholderData: (prev) => prev,
  });

  const [editing, setEditing] = useState<EditingTarget | null>(null);
  const [form] = Form.useForm<PartnerFormValues>();

  // 菜单"新增"快捷入口：进入即开新建弹窗
  useQuickCreateParam(() => setEditing({ id: 0 }));

  // 打开时 resetFields 清残留再灌值（防回显串值，见 3b308db 提交教训）
  useEffect(() => {
    if (!editing) return;
    form.resetFields();
    if (editing.id !== 0) {
      const row = listQuery.data?.list.find((r) => r.id === editing.id);
      if (row) {
        if (isSupplier) {
          const s = row as SupplierDto;
          form.setFieldsValue({
            name: s.name,
            contact: s.contact ?? undefined,
            phone: s.phone ?? undefined,
            address: s.address ?? undefined,
            openingBalance: s.openingBalance,
            remark: s.remark ?? undefined,
          });
        } else {
          const c = row as CustomerDto;
          form.setFieldsValue({
            name: c.name,
            phone: c.phone ?? undefined,
            openingBalance: c.openingBalance,
            remark: c.remark ?? undefined,
          });
        }
      }
    }
  }, [editing, form, listQuery.data, isSupplier]);

  const saveMut = useMutation({
    mutationFn: (values: PartnerFormValues) => {
      const base = {
        name: values.name.trim(),
        phone: values.phone?.trim() || null,
        openingBalance: values.openingBalance ?? '0',
        remark: values.remark?.trim() || null,
      };
      if (isSupplier) {
        const body = {
          ...base,
          contact: values.contact?.trim() || null,
          address: values.address?.trim() || null,
        };
        return editing?.id
          ? partnerApi.supplierUpdate({ id: editing.id, ...body })
          : partnerApi.supplierCreate(body);
      }
      return editing?.id
        ? partnerApi.customerUpdate({ id: editing.id, ...base })
        : partnerApi.customerCreate(base);
    },
    onSuccess: () => {
      message.success('保存成功');
      setEditing(null);
      queryClient.invalidateQueries({ queryKey: ['partner', kind] });
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) =>
      isSupplier ? partnerApi.supplierDelete({ id }) : partnerApi.customerDelete({ id }),
    onSuccess: () => {
      message.success('删除成功');
      queryClient.invalidateQueries({ queryKey: ['partner', kind] });
    },
  });

  const actionColumns: AgTableColumn<PartnerRow>[] = [
    {
      colId: 'actions',
      headerName: '操作',
      width: 130,
      pinned: 'right' as const,
      cellRenderer: (p: ICellRendererParams<PartnerRow>) => {
        const row = p.data;
        if (!row) return null;
        return (
          <>
            <Button type="link" size="small" onClick={() => setEditing({ id: row.id })}>
              编辑
            </Button>
            <Popconfirm
              title={`删除后不可恢复，确认删除该${entityLabel}？`}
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
  ];

  const columns: AgTableColumn<PartnerRow>[] = [
    { field: 'name', headerName: '名称', width: isSupplier ? 200 : 220, tooltipField: 'name' },
    ...(isSupplier ? SUPPLIER_MIDDLE_COLUMNS : CUSTOMER_MIDDLE_COLUMNS),
    { field: 'openingBalance', headerName: balanceLabel, width: 120, valueFormatter: (p) => money(p.value) },
    {
      field: 'remark',
      headerName: '备注',
      flex: 1,
      minWidth: 120,
      tooltipField: 'remark',
      valueFormatter: (p) => p.value ?? '—',
    },
    { field: 'createdAt', headerName: '创建时间', width: 170 },
    ...(canManage ? actionColumns : []),
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>{entityLabel}管理</Typography.Title>
      <div style={{ marginBottom: 16, display: 'flex', gap: 8 }}>
        <Input.Search
          placeholder={isSupplier ? '名称 / 联系人 / 电话' : '名称 / 电话'}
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
            新增{entityLabel}
          </Button>
        )}
      </div>

      <AgTable
        rowKey="id"
        persistenceKey={`product.${kind}`}
        columns={columns}
        rowData={listQuery.data?.list}
        loading={listQuery.isFetching}
        pagination={pagination(listQuery.data?.total ?? 0)}
      />

      <Modal
        title={editing?.id ? `编辑${entityLabel}` : `新增${entityLabel}`}
        open={!!editing}
        onCancel={() => setEditing(null)}
        confirmLoading={saveMut.isPending}
        onOk={() => form.submit()}
      >
        <Form form={form} layout="vertical" onFinish={(v) => saveMut.mutate(v)}>
          <Form.Item
            name="name"
            label={`${entityLabel}名称`}
            rules={[{ required: true, message: `请输入${entityLabel}名称` }]}
          >
            <Input maxLength={100} placeholder="重名会被拦截" />
          </Form.Item>
          {isSupplier ? (
            <>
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
            </>
          ) : (
            <Form.Item name="phone" label="电话">
              <Input maxLength={20} />
            </Form.Item>
          )}
          <Form.Item name="openingBalance" label={balanceLabel} tooltip={balanceTooltip}>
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
