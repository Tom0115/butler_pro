import type { TreeOption, TreeSelectOption } from 'naive-ui';
import { CATEGORY_MAX_LEVEL, type CategoryNodeDto } from '@butler/api-contracts';

/** 虚拟根节点"全部"：不过滤分类 */
export const ALL_CATEGORY = '__all';
/** 虚拟节点"未分类"：categoryId 为空的商品 */
export const UNCATEGORIZED = '__uncategorized';

/** 树选项携带的业务字段（parentId：编辑回显；depth：控制"加子类"显隐） */
export interface CategoryTreeOption extends TreeOption {
  parentId: string | null;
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
export function toCategoryTreeOptions(list: CategoryNodeDto[]): CategoryTreeOption[] {
  const byParent = new Map<string | null, CategoryNodeDto[]>();
  for (const n of list) {
    const bucket = byParent.get(n.parentId);
    if (bucket) bucket.push(n);
    else byParent.set(n.parentId, [n]);
  }
  // 深度护栏（2026-10-30）：递归组树没有上限时，一行成环的脏数据就够栈溢出、整页白屏。
  // 分类最深 5 级，越界即截断（真库有 FK + 服务层防环，这里防的是数据事故与将来放开导入）
  const build = (parentId: string | null, depth: number): CategoryTreeOption[] => {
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
export function flattenCategoryIds(list: CategoryNodeDto[]): string[] {
  return list.map((n) => n.id);
}

/** 上级选择器的哨兵值：0 = 不挂任何分类（作为一级大类）。与 ALL_CATEGORY 同值，语义独立 */
export const PARENT_NONE = '__none';

/** 上级选择器的树节点（key / label / children 是 NTreeSelect 的默认字段名） */
export interface CategoryParentTreeNode extends TreeSelectOption {
  key: string;
  label: string;
  children?: CategoryParentTreeNode[];
}

/**
 * 上级候选树：排除自己与自己的全部子孙（防环），其余分支都可选。
 *
 * 为什么是树而不是平铺下拉：唯一性只在「同级内」成立，不同父级下允许同名——平铺时只能靠
 * 「一级 / 二级 / 本级」长路径串区分，扫一眼看不出结构；树形缩进直接给出隶属关系，选错的位置
 * 也能当场看出来。
 *
 * 顶层那个「无（作为一级大类）」是选择项、不是所有分类的父节点，所以它与根分类平级，
 * 不包住它们（包起来会让人以为选中它就是选中"全部"这个分类）。
 */
export function toParentTreeOptions(
  list: CategoryNodeDto[],
  excludeId: string | null,
): CategoryParentTreeNode[] {
  const blocked = new Set<string>();
  if (excludeId != null) {
    blocked.add(excludeId);
    // 子孙是"父在 blocked 里"的传递闭包；分类最深 5 级，循环几轮就收敛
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
  const byParent = new Map<string | null, CategoryNodeDto[]>();
  for (const n of list) {
    if (blocked.has(n.id)) continue;
    const bucket = byParent.get(n.parentId);
    if (bucket) bucket.push(n);
    else byParent.set(n.parentId, [n]);
  }
  // 同上层深护栏：脏数据成环时截断，不是无限递归
  const build = (parentId: string | null, depth: number): CategoryParentTreeNode[] => {
    if (depth > CATEGORY_MAX_LEVEL) return [];
    return (byParent.get(parentId) ?? [])
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
      .map((n) => {
        const children = build(n.id, depth + 1);
        return { key: n.id, label: n.name, children: children.length ? children : undefined };
      });
  };
  return [{ key: PARENT_NONE, label: '无（作为一级大类）' }, ...build(null, 1)];
}

/** 某分类是否还可加子类（深度未达封顶） */
export function canHaveChildren(depth: number): boolean {
  return depth < CATEGORY_MAX_LEVEL;
}
