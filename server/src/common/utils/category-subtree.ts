import { collectDescendantIds, type CategoryEdge } from './category-descendants.js';

// “某分类 + 全部子孙”id 集合唯一入口（四处消费共用）：rootId 恒在结果里，改成空数组前必须先给所有 raw SQL 补 length 守卫

// 只需 category.findMany 读取能力：PrismaService 与事务客户端都满足，传 this.prisma 或 tx 均可
export type CategoryEdgeSource = {
  category: {
    findMany(args: {
      select: { id: true; parentId: true };
    }): Promise<CategoryEdge[]>;
  };
};

export async function loadCategorySubtreeIds(
  source: CategoryEdgeSource,
  rootId: bigint,
): Promise<bigint[]> {
  const rows = await source.category.findMany({ select: { id: true, parentId: true } });
  return collectDescendantIds(rows, rootId);
}
