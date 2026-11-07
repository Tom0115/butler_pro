import { collectDescendantIds, type CategoryEdge } from './category-descendants.js';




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
