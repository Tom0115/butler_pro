import { useState } from 'react';
import { App, Button, Cascader, Input, Select, Space, Typography } from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ProductDto } from '@butler/api-contracts';
import { productApi } from '../../api/product';
import { catalogApi } from '../../api/catalog';
import { FillTable } from '../../components/fill-table';
import { usePermission } from '../../hooks/use-permission';
import { useDebounced } from '../../hooks/use-debounced';
import { usePagination } from '../../hooks/use-pagination';
import { useQuickCreateParam } from '../../hooks/use-quick-create';
import { buildProductColumns } from './product-columns';
import { ProductEditorDrawer, type ProductEditorState } from './product-editor-drawer';
import { ProductImportModal } from './import-modal';

/** 搜索输入无命中时的引导提示（5.4 空结果提示） */
const EMPTY_SEARCH_HINT = '未找到匹配商品，试试用空格分开关键词';

/** 商品管理（3.1）：列表 + 筛选 + 新建/编辑/复制抽屉 + Excel 批量导入 */
export default function ProductListPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const { has } = usePermission();
  const canManage = has('product.manage');
  const canSeeCost = has('product.cost');

  // ---------------- 列表状态 ----------------
  const [keywords, setKeywords] = useState('');
  const [categoryId, setCategoryId] = useState<number | undefined>();
  const [status, setStatus] = useState<'enabled' | 'disabled' | undefined>();
  const [importOpen, setImportOpen] = useState(false);
  const debouncedKeywords = useDebounced(keywords);
  const { page, pageSize, setPage, pagination } = usePagination();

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

  const cascaderOptions = (categoryQuery.data?.list ?? []).map((p) => ({
    value: p.id,
    label: p.name,
    children: p.children.length
      ? p.children.map((c) => ({ value: c.id, label: c.name }))
      : undefined,
  }));

  // ---------------- 编辑抽屉 ----------------
  const [editor, setEditor] = useState<ProductEditorState | null>(null);

  const openCreate = () => {
    productApi
      .productNextCode({})
      .then(({ code }) => setEditor({ id: 0, code }))
      .catch(() => setEditor({ id: 0, code: '' }));
  };

  // 菜单"新增商品"快捷入口（/product/create 重定向至此带 ?create=1）：进入即开新建抽屉
  useQuickCreateParam(openCreate);

  const openCopy = (row: ProductDto) => {
    productApi
      .productNextCode({})
      .then(({ code }) => setEditor({ id: 0, code, copyFrom: row }))
      .catch(() => setEditor({ id: 0, code: '', copyFrom: row }));
  };

  const deleteMut = useMutation({
    mutationFn: (id: number) => productApi.productDelete({ id }),
    onSuccess: () => {
      message.success('删除成功');
      queryClient.invalidateQueries({ queryKey: ['product'] });
    },
  });

  const columns = buildProductColumns(canManage, canSeeCost, {
    onEdit: (row) => setEditor({ id: row.id, code: '' }),
    onCopy: openCopy,
    onDelete: (id) => deleteMut.mutate(id),
  });

  return (
    <div className="fill-page">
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

      <FillTable
        tableKey="product.list"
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
        pagination={pagination(listQuery.data?.total ?? 0)}
      />

      <ProductImportModal
        open={importOpen}
        onClose={() => {
          setImportOpen(false);
          queryClient.invalidateQueries({ queryKey: ['product'] });
        }}
      />

      <ProductEditorDrawer editor={editor} onClose={() => setEditor(null)} />
    </div>
  );
}
