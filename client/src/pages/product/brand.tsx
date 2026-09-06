import type { BrandDto } from '@butler/api-contracts';
import { catalogApi } from '../../api/catalog';
import { CatalogPage } from '../../components/catalog-page';
import type { AgTableColumn } from '../../components/ag-table';
import { useQuery } from '@tanstack/react-query';

const brandColumns: AgTableColumn<BrandDto>[] = [
  { field: 'name', headerName: '名称', width: 240 },
  {
    field: 'remark',
    headerName: '备注',
    flex: 1,
    minWidth: 120,
    tooltipField: 'remark',
    valueFormatter: (p) => p.value ?? '—',
  },
  { field: 'createdAt', headerName: '创建时间', width: 170 },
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
