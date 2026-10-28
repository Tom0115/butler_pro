import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { CategorySortDto } from '@butler/api-contracts';
import { masterDataApi } from '@/api/master-data';

/** 分类保存入参（id = 0 表示新建） */
export interface CategorySavePayload {
  id: number;
  parentId: number | null;
  name: string;
  sortOrder?: number;
}

/**
 * 分类服务端状态收口：树查询（key 与 CategoryCascader 共享，增删改后全站级联刷新）
 * + 新建/更新/排序/删除。面板/树/弹窗都不直接碰 masterDataApi，
 * 改分类的服务端行为只有这一个入口。
 */
export function useCategoryActions() {
  const queryClient = useQueryClient();

  const { data: treeData } = useQuery({
    queryKey: ['master-data', 'category', 'tree'],
    queryFn: () => masterDataApi.categoryTree({}),
  });

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ['master-data', 'category'] });
  }

  const { mutate: save, isPending: saving } = useMutation({
    mutationFn: (values: CategorySavePayload) =>
      values.id
        ? masterDataApi.categoryUpdate({
            id: values.id,
            name: values.name,
            parentId: values.parentId ?? null,
            sortOrder: values.sortOrder,
          })
        : masterDataApi.categoryCreate({
            name: values.name,
            parentId: values.parentId ?? null,
            sortOrder: values.sortOrder,
          }),
    onSuccess: invalidate,
  });

  const { mutate: sort } = useMutation({
    mutationFn: (dto: CategorySortDto) => masterDataApi.categorySort(dto),
    onSuccess: invalidate,
  });

  const { mutate: remove } = useMutation({
    mutationFn: (id: number) => masterDataApi.categoryDelete({ id }),
    onSuccess: invalidate,
  });

  return { treeData, save, saving, sort, remove };
}
