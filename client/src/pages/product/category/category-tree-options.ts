import type { TreeOption } from 'naive-ui';
import { CATEGORY_MAX_LEVEL, type CategoryNode } from '@butler/api-contracts';

/** 虚拟根节点"全部"：不过滤分类 */
export const ALL_CATEGORY = 0;
/** 虚拟节点"未分类"：categoryId 为空的商品 */
export const UNCATEGORIZED = -1;

/** 树选项携带的业务字段（parentId：编辑回显与拖拽同层判定；depth：控制"加子类"显隐） */
export interface CategoryTreeOption extends TreeOption {
  parentId: number | null;
  sortOrder: number;
  /** 乐观锁版本号：编辑弹窗确认时原样回传（虚拟节点为 0，它们不可编辑） */
  version: number;
  depth: number;
}

/**
 * 分类平铺数据 + 虚拟节点 → naive NTree options。
 * 结构：虚拟根"全部"包住"未分类"与全部真实分类（参考图形态：全部可折叠，其余为其子节点）；
 * 真实分类任意级嵌套（5 级封顶由服务端校验），其 parentId 仍为数据层父级（顶层为 null）。
 */
export function toCategoryTreeOptions(list: CategoryNode[]): CategoryTreeOption[] {
  const byParent = new Map<number | null, CategoryNode[]>();
  for (const n of list) {
    const bucket = byParent.get(n.parentId);
    if (bucket) bucket.push(n);
    else byParent.set(n.parentId, [n]);
  }
  // 深度护栏（2026-10-30）：递归组树没有上限时，一行成环的脏数据就够栈溢出、整页白屏。
  // 分类最深 5 级，越界即截断（真库有 FK + 服务层防环，这里防的是数据事故与将来放开导入）
  const build = (parentId: number | null, depth: number): CategoryTreeOption[] => {
    if (depth > CATEGORY_MAX_LEVEL) return [];
    return (byParent.get(parentId) ?? []).map((n) => {
      const children = build(n.id, depth + 1);
      return {
        key: n.id,
        label: n.name,
        parentId,
        sortOrder: n.sortOrder,
        version: n.version,
        depth,
        children: children.length ? children : undefined,
      };
    });
  };
  return [
    {
      key: ALL_CATEGORY,
      label: '全部',
      parentId: null,
      sortOrder: 0,
      version: 0,
      depth: 0,
      children: [
        {
          key: UNCATEGORIZED,
          label: '未分类',
          parentId: null,
          sortOrder: 0,
          version: 0,
          depth: 0,
        },
        ...build(null, 1),
      ],
    },
  ];
}

/** 扁平收集全部分类 id（判断某个选中项是否仍存在） */
export function flattenCategoryIds(list: CategoryNode[]): number[] {
  return list.map((n) => n.id);
}

/** 可选上级候选：path 是「一级 / 二级 / 本级」的层级路径，用于下拉里区分同名分类 */
export interface CategoryParentOption {
  id: number;
  name: string;
  path: string;
}

/**
 * 可选上级候选：排除自己与自己的全部子孙（防环）；其余同级/上级/下级分支均可选。
 * list 为平铺分类数据。
 *
 * 为什么带 path：唯一性只在「同级内」成立，不同父级下允许同名——下拉里只显示名字时，
 * 两个「开关」根本无法区分，选错就是把分类挪到另一个分支下（可见但难察觉）。
 */
export function parentCandidates(
  list: CategoryNode[],
  excludeId: number | null,
): CategoryParentOption[] {
  const blocked = new Set<number>();
  if (excludeId != null) {
    blocked.add(excludeId);
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of list) {
        if (n.parentId != null && blocked.has(n.parentId) && !blocked.has(n.id)) {
          blocked.add(n.id);
          grew = true;
        }
      }
    }
  }
  const byId = new Map(list.map((n) => [n.id, n]));
  // 逐个向上拼接（分类最深 5 级）；seen 兜的是脏数据成环，正常数据走不到
  const pathOf = (id: number): string => {
    const parts: string[] = [];
    const seen = new Set<number>();
    let cur: CategoryNode | undefined = byId.get(id);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      parts.unshift(cur.name);
      cur = cur.parentId == null ? undefined : byId.get(cur.parentId);
    }
    return parts.join(' / ');
  };
  return list
    .filter((n) => !blocked.has(n.id))
    .map((n) => ({ id: n.id, name: n.name, path: pathOf(n.id) }));
}

/** 某分类是否还可加子类（深度未达封顶） */
export function canHaveChildren(depth: number): boolean {
  return depth < CATEGORY_MAX_LEVEL;
}
