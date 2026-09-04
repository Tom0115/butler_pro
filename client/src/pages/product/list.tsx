import { useEffect, useMemo, useState } from 'react';
import {
  App,
  AutoComplete,
  Button,
  Cascader,
  Drawer,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import {
  PRODUCT_STATUS,
  PRODUCT_STATUS_NAMES,
  type ProductDto,
  type ProductSaveDto,
} from '@butler/api-contracts';
import { productApi, catalogApi } from '../../api/product';
import { usePermission } from '../../hooks/usePermission';
import { useDebounced } from '../../hooks/use-debounced';
import { money } from '../../utils/format';
import { ProductImportModal } from './import-modal';

/** 搜索输入无命中时的引导提示（5.4 空结果提示） */
const EMPTY_SEARCH_HINT = '未找到匹配商品，试试用空格分开关键词';

interface BrandOption {
  id: number;
  name: string;
}

type FormValues = {
  code: string;
  name: string;
  aliases?: string[];
  categoryPath: number[];
  brandName?: string;
  spec?: string | null;
  unitId: number;
  salePrice: string;
  minSalePrice?: string | null;
  minStock?: string | null;
  maxStock?: string | null;
  initialQty?: string;
  initialAvgCost?: string;
  status: 'enabled' | 'disabled';
  remark?: string | null;
};

/** 编辑态上下文：null=关闭；id=0 表示新建（含复制带出的初值） */
interface EditorState {
  id: number;
  code: string;
  copyFrom?: ProductDto | null;
}

export default function ProductListPage() {
  const { message, modal } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canManage = has('product.manage');
  const canSeeCost = has('product.cost');

  // ---------------- 列表状态 ----------------
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [keywords, setKeywords] = useState('');
  const [categoryId, setCategoryId] = useState<number | undefined>();
  const [status, setStatus] = useState<'enabled' | 'disabled' | undefined>();
  const [importOpen, setImportOpen] = useState(false);
  const debouncedKeywords = useDebounced(keywords);

  const listQuery = useQuery({
    queryKey: ['product', 'list', { page, pageSize, keywords: debouncedKeywords, categoryId, status }],
    queryFn: () =>
      productApi.productList({
        page,
        pageSize,
        keywords: debouncedKeywords || undefined,
        categoryId,
        status,
      }),
    placeholderData: (prev) => prev,
  });

  const categoryQuery = useQuery({
    queryKey: ['catalog', 'category', ''],
    queryFn: () => catalogApi.categoryTree({}),
  });

  const cascaderOptions = useMemo(() => {
    const tree = categoryQuery.data?.list ?? [];
    return tree.map((p) => ({
      value: p.id,
      label: p.name,
      children: p.children.length
        ? p.children.map((c) => ({ value: c.id, label: c.name }))
        : undefined,
    }));
  }, [categoryQuery.data]);

  // ---------------- 编辑抽屉 ----------------
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [form] = Form.useForm<FormValues>();

  const unitOptions = useQuery({
    queryKey: ['product', 'unit-options'],
    queryFn: () => productApi.unitOptions(),
    enabled: !!editor,
  });

  const brandOptions = useQuery({
    queryKey: ['product', 'brand-options'],
    queryFn: () => productApi.brandOptions({}),
    enabled: !!editor,
  });

  // 打开时 resetFields 清残留再灌值（官方推荐做法，防回显串值——见 3b308db 提交教训）
  useEffect(() => {
    if (!editor) return;
    form.resetFields();
    if (editor.id === 0) {
      const copy = editor.copyFrom;
      form.setFieldsValue({
        code: editor.code,
        name: copy?.name ?? '',
        aliases: copy?.aliases ?? [],
        categoryPath: copy ? [copy.categoryId] : undefined,
        brandName: copy?.brandName ?? undefined,
        spec: copy?.spec ?? undefined,
        unitId: copy?.unitId ?? undefined,
        salePrice: copy?.salePrice ?? undefined,
        minSalePrice: copy?.minSalePrice ?? undefined,
        minStock: copy?.minStock ?? undefined,
        maxStock: copy?.maxStock ?? undefined,
        status: copy ? 'enabled' : 'enabled',
        remark: copy?.remark ?? undefined,
        initialQty: undefined,
        initialAvgCost: undefined,
      });
    }
  }, [editor, form]);

  // 编辑态：打开抽屉后拉详情灌入完整表单（列表行缺成本等字段，以详情为准）
  const detailQuery = useQuery({
    queryKey: ['product', 'detail', editor?.id],
    queryFn: () => productApi.productDetail({ id: editor!.id }),
    enabled: !!editor && editor.id !== 0,
  });
  useEffect(() => {
    if (!editor || editor.id === 0) return;
    const d = detailQuery.data;
    if (!d) return;
    form.setFieldsValue({
      code: d.code,
      name: d.name,
      aliases: d.aliases,
      categoryPath: [d.categoryId],
      brandName: d.brandName ?? undefined,
      spec: d.spec ?? undefined,
      unitId: d.unitId,
      salePrice: d.salePrice,
      minSalePrice: d.minSalePrice ?? undefined,
      minStock: d.minStock ?? undefined,
      maxStock: d.maxStock ?? undefined,
      status: d.status,
      remark: d.remark ?? undefined,
    });
  }, [editor, detailQuery.data, form]);

  const openCreate = () => {
    productApi
      .productNextCode({})
      .then(({ code }) => setEditor({ id: 0, code }))
      .catch(() => setEditor({ id: 0, code: '' }));
  };

  // 菜单"新增商品"快捷入口（/product/create 重定向至此带 ?create=1）：进入即开新建抽屉
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('create') === '1') {
      setSearchParams({}, { replace: true });
      openCreate();
    }
    // 仅挂载时执行一次（跳转参数只需消费一次）
  }, []);

  const openCopy = (row: ProductDto) => {
    productApi
      .productNextCode({})
      .then(({ code }) => setEditor({ id: 0, code, copyFrom: row }))
      .catch(() => setEditor({ id: 0, code: '', copyFrom: row }));
  };

  // ---------------- 保存（含防重两级确认） ----------------

  /** 表单值 → 契约保存体（新建/编辑/防重重发共用，防字段漂移） */
  function buildBase(values: FormValues, brandId: number | null): ProductSaveDto {
    return {
      code: values.code.trim(),
      name: values.name.trim(),
      aliases: values.aliases ?? [],
      categoryId: values.categoryPath[values.categoryPath.length - 1],
      brandId,
      spec: values.spec?.trim() || null,
      unitId: values.unitId,
      salePrice: values.salePrice,
      minSalePrice: values.minSalePrice ?? null,
      minStock: values.minStock ?? null,
      maxStock: values.maxStock ?? null,
      status: values.status,
      remark: values.remark?.trim() || null,
    };
  }

  async function resolveBrandId(values: FormValues): Promise<number | null> {
    const brandName = values.brandName?.trim();
    if (!brandName) return null;
    const known = (brandOptions.data?.list ?? []).find((b: BrandOption) => b.name === brandName);
    return known ? known.id : (await productApi.brandEnsure({ name: brandName })).id;
  }

  function afterSaved() {
    message.success('保存成功');
    setEditor(null);
    queryClient.invalidateQueries({ queryKey: ['product'] });
  }

  const saveMut = useMutation({
    mutationFn: async (values: FormValues) => {
      if (!editor) return null;
      const brandId = await resolveBrandId(values);
      const base = buildBase(values, brandId);
      if (editor.id !== 0) {
        return productApi.productUpdate({ id: editor.id, ...base });
      }
      return productApi.productCreate({
        ...base,
        initialQty: values.initialQty,
        initialAvgCost: values.initialAvgCost,
        confirmed: false,
      });
    },
    onError: (err: unknown) => {
      // 防重拦截（PRODUCT_DUPLICATE_SUSPECT）：details 带疑似清单 → 弹确认框后带 confirmed 重发
      const e = err as { code?: string; details?: { level: 'strong' | 'weak'; items: Array<{ id: number; code: string; name: string; spec: string | null; brandName: string | null }> } };
      if (e?.code !== 'PRODUCT_DUPLICATE_SUSPECT' || !e.details || !editor || editor.id !== 0) return;
      const formValues = form.getFieldsValue();
      modal.confirm({
        title: e.details.level === 'strong' ? '高度疑似重复商品' : '发现同名商品',
        width: 520,
        content: (
          <div>
            <p>
              {e.details.level === 'strong'
                ? '已有商品的 名称+规格+品牌 完全相同，请确认是否重复建档：'
                : '已有同名商品（规格/品牌不同），同名不同规格属合法情况，仅提醒确认：'}
            </p>
            <ul style={{ paddingLeft: 20 }}>
              {e.details.items.map((it) => (
                <li key={it.id}>
                  {it.code} · {it.name}
                  {it.spec ? ` · ${it.spec}` : ''}
                  {it.brandName ? ` · ${it.brandName}` : ''}
                </li>
              ))}
            </ul>
          </div>
        ),
        okText: '确认是新商品，仍要保存',
        cancelText: '返回检查',
        onOk: async () => {
          const brandId = await resolveBrandId(formValues);
          await productApi.productCreate({
            ...buildBase(formValues, brandId),
            initialQty: formValues.initialQty,
            initialAvgCost: formValues.initialAvgCost,
            confirmed: true,
          });
          afterSaved();
        },
      });
    },
    onSuccess: (data) => {
      if (!data) return;
      afterSaved();
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) => productApi.productDelete({ id }),
    onSuccess: () => {
      message.success('删除成功');
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  // ---------------- 表格列 ----------------
  const costColumns: ColumnsType<ProductDto> = canSeeCost
    ? [
      { title: '移动均价', dataIndex: 'avgCost', width: 100, render: money },
      { title: '最近进价', dataIndex: 'lastCostPrice', width: 100, render: money },
      { title: '最近入库', dataIndex: 'lastPurchaseDate', width: 110, render: (v) => v ?? '—' },
      {
        title: '默认供应商',
        dataIndex: 'defaultSupplierName',
        width: 110,
        render: (v) => v ?? '—',
      },
    ]
    : [];

  const columns: ColumnsType<ProductDto> = [
    { title: '编码', dataIndex: 'code', width: 90 },
    { title: '名称', dataIndex: 'name', width: 160, ellipsis: true },
    { title: '规格', dataIndex: 'spec', width: 110, ellipsis: true, render: (v) => v ?? '—' },
    { title: '分类', dataIndex: 'categoryName', width: 110, ellipsis: true },
    { title: '品牌', dataIndex: 'brandName', width: 100, render: (v) => v ?? '—' },
    { title: '单位', dataIndex: 'unitName', width: 70 },
    { title: '销售价', dataIndex: 'salePrice', width: 100, render: money },
    {
      title: '最低售价',
      dataIndex: 'minSalePrice',
      width: 100,
      render: (v) => (v == null ? '不限制' : money(v)),
    },
    { title: '库存', dataIndex: 'qty', width: 90, render: (v) => v ?? 0 },
    ...costColumns,
    {
      title: '状态',
      dataIndex: 'status',
      width: 80,
      render: (v: ProductDto['status']) => (
        <Tag color={v === PRODUCT_STATUS.ENABLED ? 'green' : 'default'}>
          {PRODUCT_STATUS_NAMES[v]}
        </Tag>
      ),
    },
    ...(canManage
      ? [
        {
          title: '操作',
          key: 'actions',
          width: 170,
          fixed: 'right' as const,
          render: (_: unknown, record: ProductDto) => (
            <>
              <Button type="link" size="small" onClick={() => setEditor({ id: record.id, code: '' })}>
                编辑
              </Button>
              <Button type="link" size="small" onClick={() => openCopy(record)}>
                复制
              </Button>
              <Popconfirm
                title="删除后不可恢复，确认删除该商品？"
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
      <Typography.Title level={4}>商品管理</Typography.Title>
      <Space style={{ marginBottom: 16 }} wrap>
        <Input.Search
          placeholder="多关键词空格分隔，如：zt nxb 63"
          style={{ width: 280 }}
          allowClear
          value={keywords}
          onChange={(e) => {
            setKeywords(e.target.value);
            setPage(1);
          }}
        />
        <Cascader
          placeholder="分类"
          style={{ width: 180 }}
          options={cascaderOptions}
          changeOnSelect
          value={categoryId != null ? [categoryId] : undefined}
          onChange={(v) => {
            setCategoryId(v?.length ? (v[v.length - 1] as number) : undefined);
            setPage(1);
          }}
          allowClear
        />
        <Select
          placeholder="状态"
          style={{ width: 110 }}
          allowClear
          value={status}
          options={[
            { value: 'enabled', label: '启用' },
            { value: 'disabled', label: '停用' },
          ]}
          onChange={(v) => {
            setStatus(v);
            setPage(1);
          }}
        />
        <Button icon={<ReloadOutlined />} onClick={() => listQuery.refetch()} />
        {canManage && (
          <>
            <Button onClick={() => setImportOpen(true)}>批量导入</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
              新增商品
            </Button>
          </>
        )}
      </Space>

      <Table
        rowKey="id"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
        loading={listQuery.isFetching}
        scroll={{ x: 1200 }}
        locale={{
          emptyText:
            debouncedKeywords && !listQuery.isFetching
              ? EMPTY_SEARCH_HINT
              : undefined,
        }}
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

      <ProductImportModal
        open={importOpen}
        onClose={() => {
          setImportOpen(false);
          queryClient.invalidateQueries({ queryKey: ['product'] });
        }}
      />

      <Drawer
        title={editor?.id ? '编辑商品' : '新增商品'}
        width={560}
        open={!!editor}
        onClose={() => setEditor(null)}
        extra={
          <Space>
            <Button onClick={() => setEditor(null)}>取消</Button>
            <Button type="primary" loading={saveMut.isPending} onClick={() => form.submit()}>
              保存
            </Button>
          </Space>
        }
      >
        <Form form={form} layout="vertical" onFinish={(v) => saveMut.mutate(v)}>
          <Space style={{ display: 'flex' }} size={12}>
            <Form.Item
              name="code"
              label="商品编码"
              rules={[
                { required: true, message: '请输入商品编码' },
                { pattern: /^\d+$/, message: '编码须为纯数字' },
              ]}
              style={{ width: 150 }}
            >
              <Input maxLength={32} />
            </Form.Item>
            <Form.Item
              name="name"
              label="商品名称"
              rules={[{ required: true, message: '请输入商品名称' }]}
              style={{ flex: 1, minWidth: 300 }}
            >
              <Input maxLength={100} />
            </Form.Item>
          </Space>

          <Form.Item
            name="aliases"
            label="别名（回车添加，店内叫法）"
            extra="用于搜索匹配，不能包含逗号"
          >
            <Select
              mode="tags"
              placeholder="输入别名后回车"
              open={false}
              tokenSeparators={[',']}
              maxCount={20}
            />
          </Form.Item>

          <Space style={{ display: 'flex' }} size={12} align="start">
            <Form.Item
              name="categoryPath"
              label="分类"
              rules={[{ required: true, message: '请选择分类' }]}
              style={{ width: 220 }}
            >
              <Cascader options={cascaderOptions} placeholder="大类 / 小类" changeOnSelect />
            </Form.Item>
            <Form.Item name="brandName" label="品牌" style={{ width: 220 }}>
              <AutoComplete
                // 联想输入（3.1）：输关键词出已录品牌可直接选；未录的保留原文，保存时 brandEnsure 随手建
                options={(brandOptions.data?.list ?? []).map((b) => ({ value: b.name }))}
                filterOption={(input, option) =>
                  String(option?.value ?? '').toLowerCase().includes(input.toLowerCase())
                }
                placeholder="输入可选，选已有或回车新建"
                allowClear
              />
            </Form.Item>
          </Space>

          <Space style={{ display: 'flex' }} size={12} align="start">
            <Form.Item name="spec" label="规格" style={{ width: 150 }}>
              <Input maxLength={50} placeholder="如 500ml×24" />
            </Form.Item>
            <Form.Item
              name="unitId"
              label="单位"
              rules={[{ required: true, message: '请选择单位' }]}
              style={{ width: 120 }}
            >
              <Select
                options={(unitOptions.data?.list ?? []).map((u) => ({
                  value: u.id,
                  label: u.name,
                }))}
                loading={unitOptions.isFetching}
              />
            </Form.Item>
            <Form.Item name="status" label="状态" style={{ width: 110 }}>
              <Select
                options={[
                  { value: 'enabled', label: '启用' },
                  { value: 'disabled', label: '停用' },
                ]}
              />
            </Form.Item>
          </Space>

          <Space style={{ display: 'flex' }} size={12} align="start">
            <Form.Item
              name="salePrice"
              label="销售价"
              rules={[{ required: true, message: '请输入销售价' }]}
              style={{ width: 130 }}
            >
              <InputNumber stringMode min="0" precision={2} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item
              name="minSalePrice"
              label="最低售价"
              tooltip="开单改价低于它会被拦截；不填 = 不限制"
              style={{ width: 130 }}
            >
              <InputNumber stringMode min="0" precision={2} style={{ width: '100%' }} />
            </Form.Item>
          </Space>

          <Space style={{ display: 'flex' }} size={12} align="start">
            <Form.Item name="minStock" label="库存下限" tooltip="低于下限库存预警" style={{ width: 130 }}>
              <InputNumber stringMode min="0" precision={2} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item name="maxStock" label="库存上限" tooltip="高于上限提示积压" style={{ width: 130 }}>
              <InputNumber stringMode min="0" precision={2} style={{ width: '100%' }} />
            </Form.Item>
          </Space>

          {editor?.id === 0 && (
            <Space style={{ display: 'flex' }} size={12} align="start">
              <Form.Item
                name="initialQty"
                label="期初库存"
                tooltip="不填 = 0；将生成一笔“期初”流水"
                style={{ width: 130 }}
              >
                <InputNumber stringMode min="0" precision={2} style={{ width: '100%' }} />
              </Form.Item>
              <Form.Item
                name="initialAvgCost"
                label="期初成本"
                tooltip="作为移动加权平均成本的初始值"
                style={{ width: 130 }}
              >
                <InputNumber stringMode min="0" precision={2} style={{ width: '100%' }} />
              </Form.Item>
            </Space>
          )}

          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} maxLength={500} />
          </Form.Item>
        </Form>
      </Drawer>
    </div>
  );
}
