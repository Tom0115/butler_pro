import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { CategorySortDto } from '@butler/api-contracts';
import { catalogApi } from '@/api/catalog';

/** 分类保存入参（id = 0 表示新建；status 仅编辑传 = 启停，undefined = 不改动） */
export interface CategorySavePayload {
  id: number;
  parentId: number | null;
  name: string;
  sortOrder?: number;
  status?: 'enabled' | 'disabled';
}

/**
 * 分类服务端状态收口：树查询（key 与 CategoryCascader 共享，增删改后全站级联刷新）
 * + 新建/更新/排序/删除。面板/树/弹窗都不直接碰 catalogApi，
 * 改分类的服务端行为只有这一个入口。
 */
export function useCategoryActions() {
  const queryClient = useQueryClient();

  const { data: treeData } = useQuery({
    queryKey: ['catalog', 'category', 'tree'],
    queryFn: () => catalogApi.categoryTree({}),
  });

  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ['catalog', 'category'] });
  }

  const { mutate: save, isPending: saving } = useMutation({
    mutationFn: (values: CategorySavePayload) =>
      values.id
        ? catalogApi.categoryUpdate({
            id: values.id,
            name: values.name,
            parentId: values.parentId ?? null,
            sortOrder: values.sortOrder,
            ...(values.status ? { status: values.status } : {}),
          })
        : catalogApi.categoryCreate({
            name: values.name,
            parentId: values.parentId ?? null,
            sortOrder: values.sortOrder,
          }),
    onSuccess: invalidate,
  });

  const { mutate: sort } = useMutation({
    mutationFn: (dto: CategorySortDto) => catalogApi.categorySort(dto),
    onSuccess: invalidate,
  });

  const { mutate: remove } = useMutation({
    mutationFn: (id: number) => catalogApi.categoryDelete({ id }),
    onSuccess: invalidate,
  });

  return { treeData, save, saving, sort, remove };
}
