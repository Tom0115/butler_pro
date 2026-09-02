import type { ColumnsType } from 'antd/es/table';
import type { BrandDto } from '@butler/api-contracts';
import { catalogApi } from '../../api/product';
import { CatalogPage } from '../../components/catalog-page';
import { useQuery } from '@tanstack/react-query';

const brandColumns: ColumnsType<BrandDto> = [
  { title: '名称', dataIndex: 'name', width: 240 },
  { title: '备注', dataIndex: 'remark', ellipsis: true, render: (v) => v ?? '—' },
  { title: '创建时间', dataIndex: 'createdAt', width: 170 },
];

export default function BrandPage() {
  function useBrandList(keyword: string) {
    return useQuery({
      queryKey: ['catalog', 'brand', keyword],
      queryFn: () => catalogApi.brandList({ keyword: keyword || undefined }),
    });
  }
  return (
    <CatalogPage<BrandDto>
      title="品牌"
      useList={useBrandList}
      columns={brandColumns}
      nameMaxLength={50}
      supportsRemark
      save={(v) =>
        v.id
          ? catalogApi.brandUpdate({ id: v.id, name: v.name, remark: v.remark })
          : catalogApi.brandCreate({ name: v.name, remark: v.remark })
      }
      remove={(id) => catalogApi.brandDelete({ id })}
    />
  );
}
