import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import type { CategorySortDto } from '@butler/api-contracts';
import { masterDataApi } from '@/api/master-data';
import { productApi } from '@/api/product';

/** 分类保存入参（id = 0 表示新建） */
export interface CategorySavePayload {
  id: number;
  parentId: number | null;
  name: string;
  /** 乐观锁版本号：编辑时必带（来自树节点），新建不带。见 CategoryUpdateSchema.version */
  version?: number;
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

  // 删除确认里的"这个分类下有多少商品"：商品列表的分类筛选本身就是按子树聚合，
  // 与服务端删除时的引用判定同口径，所以直接拿它当预览，不新增聚合端点。
  // pageSize=1 只要 total；结果按分类 id 缓存，重复弹确认不再发请求
  const productCounts = ref(new Map<number, number>());
  async function loadProductCount(id: number) {
    if (productCounts.value.has(id)) return;
    try {
      const r = await productApi.productList({ page: 1, pageSize: 1, categoryId: id });
      productCounts.value.set(id, r.total);
    } catch {
      // 统计失败不影响删除本身：文案退化成「商品数未知」，服务端仍会拦
      productCounts.value.set(id, -1);
    }
  }

  // 分类改名/删除会改到别处的**联表副本**：库存列表的分类列（['inventory','stock'] 的
  // categoryName）与商品详情抽屉（['product']）都是服务端联表取值，只失效本域会让它们
  // 一直陈旧（keep-alive 页签不重挂载 + refetchOnWindowFocus:false，没有路径能触发重拉）。
  // 坑 135：失效前缀按"谁读了这份数据"列全，不是按"我改了哪张表"。
  function invalidate() {
    // 分类结构变了 → 之前按分类统计的商品数一律作废（移动/删除都会改归属）
    productCounts.value.clear();
    void queryClient.invalidateQueries({ queryKey: ['master-data', 'category'] });
    void queryClient.invalidateQueries({ queryKey: ['product'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
  }

  const { mutate: save, isPending: saving } = useMutation({
    mutationFn: (values: CategorySavePayload) =>
      values.id
        ? masterDataApi.categoryUpdate({
            id: values.id,
            name: values.name,
            parentId: values.parentId ?? null,
            // 编辑不带位置：位置只由排序端点整组重写（见 CategoryUpdateSchema 的 omit 注释）
            // 编辑态一定带 version（树节点透传）；漏传时退 0 会在服务端变成"已被他人修改"，
            // 属于可见失败而不是静默覆盖，所以这里不需要额外断言
            version: values.version ?? 0,
          })
        : masterDataApi.categoryCreate({
            name: values.name,
            parentId: values.parentId ?? null,
          }),
    onSuccess: invalidate,
  });

  const { mutate: sort } = useMutation({
    mutationFn: (dto: CategorySortDto) => masterDataApi.categorySort(dto),
    onSuccess: invalidate,
  });

  // version 随删除一起走：服务端据此拒绝"树已被他人改名/移动"的陈旧快照（不改就退化成照删）
  const { mutate: remove } = useMutation({
    mutationFn: (dto: { id: number; version: number }) => masterDataApi.categoryDelete(dto),
    onSuccess: invalidate,
  });

  return { treeData, save, saving, sort, remove, productCounts, loadProductCount };
}
