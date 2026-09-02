import type { ColumnsType } from 'antd/es/table';
import type { UnitDto } from '@butler/api-contracts';
import { catalogApi } from '../../api/product';
import { CatalogPage } from '../../components/catalog-page';
import { useQuery } from '@tanstack/react-query';

const unitColumns: ColumnsType<UnitDto> = [
  { title: '名称', dataIndex: 'name', width: 240 },
  { title: '排序', dataIndex: 'sortOrder', width: 120 },
  { title: '创建时间', dataIndex: 'createdAt', width: 170 },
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
