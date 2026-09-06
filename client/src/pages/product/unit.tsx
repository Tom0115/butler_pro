import type { UnitDto } from '@butler/api-contracts';
import { catalogApi } from '../../api/catalog';
import { CatalogPage } from '../../components/catalog-page';
import type { AgTableColumn } from '../../components/ag-table';
import { useQuery } from '@tanstack/react-query';

const unitColumns: AgTableColumn<UnitDto>[] = [
  { field: 'name', headerName: '名称', width: 240 },
  { field: 'sortOrder', headerName: '排序', width: 120 },
  { field: 'createdAt', headerName: '创建时间', width: 170 },
];

export default function UnitPage() {
  function useUnitList(keyword: string) {
    return useQuery({
      queryKey: ['catalog', 'unit', keyword],
      queryFn: () => catalogApi.unitList({ keyword: keyword || undefined }),
    });
  }
  return (
    <CatalogPage<UnitDto>
      title="单位"
      useList={useUnitList}
      columns={unitColumns}
      nameMaxLength={20}
      save={(v) =>
        v.id
          ? catalogApi.unitUpdate({ id: v.id, name: v.name })
          : catalogApi.unitCreate({ name: v.name })
      }
      remove={(id) => catalogApi.unitDelete({ id })}
    />
  );
}
