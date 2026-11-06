import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { CategorySortDto } from '@butler/api-contracts';
import { masterDataApi } from '@/api/master-data';
import type { FailurePresenter } from '@/api/failure';

/** 分类保存入参（id = 0 表示新建）。编辑时只带真正改动过的字段（差量），parentId 三态：不带=不改 / null=移到一级 / 数字=换父 */
export interface CategorySavePayload {
  id: number;
  parentId?: number | null;
  name?: string;
  /** 乐观锁版本号：编辑时必带（来自树节点），新建不带。见 CategoryUpdateSchema.version */
  version?: number;
  /** 幂等键：同一次编辑会话沿用同一个（换单换键） */
  idempotencyKey?: string;
  /** 请求期失败自呈现（版本冲突走两条出路，其余交回拦截器 toast） */
  presentFailure?: FailurePresenter;
}

/**
 * 分类服务端状态收口：树查询（key 与 CategoryCascader 共享，增删改后全站级联刷新）
 * + 新建/更新/排序/删除。面板/树/弹窗都不直接碰 masterDataApi，
 * 改分类的服务端行为只有这一个入口。
 */
export function useCategoryActions() {
  const queryClient = useQueryClient();

  const treeQueryKey = ['master-data', 'category', 'tree'] as const;
  const { data: treeData } = useQuery({
    queryKey: treeQueryKey,
    queryFn: () => masterDataApi.categoryTree({}),
  });

  // 分类改名/删除会改到别处的**联表副本**：库存列表的分类列（['inventory','stock'] 的
  // categoryName）与商品详情抽屉（['product']）都是服务端联表取值，只失效本域会让它们
  // 一直陈旧（keep-alive 页签不重挂载 + refetchOnWindowFocus:false，没有路径能触发重拉）。
  // 坑 135：失效前缀按"谁读了这份数据"列全，不是按"我改了哪张表"。
  function invalidate() {
    void queryClient.invalidateQueries({ queryKey: ['master-data', 'category'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
  }

  /**
   * 按 id 取分类树里的最新一行（分类没有单条详情端点：树是全量快照，编辑回填本来就用树节点）。
   * 冲突恢复用它拿最新 version 与内容——比「只看当前列表」稳，分类树不受筛选影响。
   */
  async function loadNode(id: number) {
    const res = await queryClient.fetchQuery({
      queryKey: treeQueryKey,
      queryFn: () => masterDataApi.categoryTree({}),
      staleTime: 0,
    });
    return res.list.find((n) => n.id === id) ?? null;
  }

  const { mutate: save, isPending: saving } = useMutation({
    mutationFn: (values: CategorySavePayload) => {
      const opts: { idempotencyKey?: string; presentFailure?: FailurePresenter } = {};
      if (values.idempotencyKey) opts.idempotencyKey = values.idempotencyKey;
      if (values.presentFailure) opts.presentFailure = values.presentFailure;
      if (values.id) {
        // 差量更新：没改的字段整段不出现（契约里 `.optional()` = 不改，不是改回旧值）
        const body: { id: number; version: number; name?: string; parentId?: number | null } = {
          id: values.id,
          // 编辑态一定带 version（树节点透传）；漏传时退 0 会在服务端变成"已被他人修改"，
          // 属于可见失败而不是静默覆盖
          version: values.version ?? 0,
        };
        if (values.name !== undefined) body.name = values.name;
        if (values.parentId !== undefined) body.parentId = values.parentId;
        return masterDataApi.categoryUpdate(body, opts);
      }
      return masterDataApi.categoryCreate(
        { name: values.name ?? '', parentId: values.parentId ?? null },
        opts,
      );
    },
    onSuccess: invalidate,
  });

  const { mutate: sort } = useMutation({
    mutationFn: (dto: CategorySortDto) => masterDataApi.categorySort(dto),
    onSuccess: invalidate,
  });

  // version 随删除一起走：服务端据此拒绝"树已被他人改名/移动"的陈旧快照（不改就退化成照删）
  const { mutate: remove } = useMutation({
    mutationFn: (dto: { id: number; version: number; idempotencyKey?: string }) =>
      masterDataApi.categoryDelete(
        { id: dto.id, version: dto.version },
        dto.idempotencyKey ? { idempotencyKey: dto.idempotencyKey } : undefined,
      ),
    onSuccess: invalidate,
  });

  return { treeData, save, saving, sort, remove, loadNode };
}
