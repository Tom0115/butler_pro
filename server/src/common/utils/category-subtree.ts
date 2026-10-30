import { collectDescendantIds, type CategoryEdge } from './category-descendants.js';

/**
 * 「某分类 + 全部子孙」id 集合的唯一入口（2026-10-30 收口）。
 *
 * 商品列表 / 库存列表 / 盘点建单 / 报表四个消费方原先各写一遍
 * `category.findMany({ select: id, parentId }) + collectDescendantIds(...)`，
 * 规则散落四处：其中报表侧把 id 直接拼进 raw SQL 的 `IN (...)`（未判 length），
 * 一旦哪天有人把"rootId 不存在"改成返回空数组，那里就是语法错。
 *
 * 契约（与 collectDescendantIds 一致，别私自在调用方补语义）：
 * - rootId 恒在返回结果里，哪怕库里没有这一行 → 调用方拼 `IN (...)` 永远不空；
 * - 要改成"分类不存在即空数组"，必须先给所有 raw SQL 消费方补 length 守卫。
 */

// 只需具备 category.findMany 的读取能力：PrismaService 与事务客户端
// （Prisma.TransactionClient）都满足，调用方传 this.prisma 或 tx 均可。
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
