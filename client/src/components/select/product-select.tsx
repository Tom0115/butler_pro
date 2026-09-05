import { useMemo, useState } from 'react';
import { Select } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useDebounced } from '../../hooks/use-debounced';
import { productApi } from '../../api/product';
import type { ProductDto } from '@butler/api-contracts';

interface ProductSelectProps {
  value?: number;
  onChange?: (value: number | undefined) => void;
  /** 选中回调（带完整商品档案，供带出最近进价等场景） */
  onPick?: (product: ProductDto | undefined) => void;
  /** 弹窗场景传 open，避免弹窗未开就请求；默认挂载即启用 */
  enabled?: boolean;
  /** 仅启用商品（开单/采购场景） */
  onlyEnabled?: boolean;
  placeholder?: string;
  style?: React.CSSProperties;
  /** 搜索空态用组件内建提示（"搜索中…"/"无匹配商品"，采购开单口径）；默认 AntD 原生空态 */
  searchHints?: boolean;
  /**
   * 编辑回显：注入当前单据已选商品，保证 Select 显示名称
   * （远程搜索结果不含未搜到的已选商品时补位）
   */
  extraOptions?: Array<{
    productId: number;
    productCode: string;
    productName: string;
    spec: string | null;
  }>;
}

/** 商品远程搜索选择：输入编码/名称/拼音多关键词，500ms 防抖拉候选（开单/采购/退货通用） */
export function ProductSelect({
  value,
  onChange,
  onPick,
  enabled = true,
  onlyEnabled = false,
  placeholder = '输入编码/名称/拼音搜索商品',
  style,
  searchHints = false,
  extraOptions,
}: ProductSelectProps) {
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounced(search, 300);

  const productQuery = useQuery({
    queryKey: ['product', 'options', { q: debouncedSearch, onlyEnabled }],
    queryFn: () =>
      productApi.productList({
        page: 1,
        pageSize: 20,
        status: onlyEnabled ? 'enabled' : undefined,
        keywords: debouncedSearch || undefined,
      }),
    enabled,
  });

  const options = useMemo(() => {
    const map = new Map<number, { value: number; label: string }>();
    for (const p of productQuery.data?.list ?? []) {
      map.set(p.id, { value: p.id, label: `${p.code} ${p.name}${p.spec ? ` ${p.spec}` : ''}` });
    }
    for (const it of extraOptions ?? []) {
      if (!map.has(it.productId)) {
        map.set(it.productId, {
          value: it.productId,
          label: `${it.productCode} ${it.productName}${it.spec ? ` ${it.spec}` : ''}`,
        });
      }
    }
    return [...map.values()];
  }, [productQuery.data, extraOptions]);

  return (
    <Select
      showSearch
      filterOption={false}
      placeholder={placeholder}
      style={style}
      value={value}
      onSearch={setSearch}
      options={options}
      loading={productQuery.isFetching}
      notFoundContent={
        searchHints ? (productQuery.isFetching ? '搜索中…' : '无匹配商品') : undefined
      }
      onChange={(v) => {
        onChange?.(v);
        if (onPick) {
          const picked = (productQuery.data?.list ?? []).find((p) => p.id === v);
          onPick(picked);
        }
      }}
    />
  );
}
