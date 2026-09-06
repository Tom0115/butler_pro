import { Cascader } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { catalogApi } from '../../api/catalog';

interface CategoryCascaderProps {
  value?: number[] | null;
  onChange?: (value: number[] | null) => void;
  placeholder?: string;
  style?: React.CSSProperties;
  allowClear?: boolean;
  /** 弹窗场景传 open，避免弹窗未开就请求；默认挂载即拉 */
  enabled?: boolean;
}

/**
 * 商品分类级联选择（两级，changeOnSelect）：内聚 categoryTree 查询与选项映射，
 * 商品列表 / 商品编辑 / 实时库存 / 盘点范围共用一份查询缓存（key ['catalog','category','tree']，
 * 前缀与分类维护页一致，分类增删改后统一失效）。
 */
export function CategoryCascader({
  value,
  onChange,
  placeholder,
  style,
  allowClear = true,
  enabled = true,
}: CategoryCascaderProps) {
  const treeQuery = useQuery({
    queryKey: ['catalog', 'category', 'tree'],
    queryFn: () => catalogApi.categoryTree({}),
    enabled,
  });

  const options = (treeQuery.data?.list ?? []).map((p) => ({
    value: p.id,
    label: p.name,
    children: p.children.length
      ? p.children.map((c) => ({ value: c.id, label: c.name }))
      : undefined,
  }));

  return (
    <Cascader
      value={value ?? undefined}
      onChange={(v) => onChange?.(v == null ? null : (v as number[]))}
      options={options}
      placeholder={placeholder}
      style={style}
      allowClear={allowClear}
      changeOnSelect
    />
  );
}
