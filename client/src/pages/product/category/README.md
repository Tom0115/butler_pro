# 商品分类面板（client/src/pages/product/category）

服务端动作只有 `use-category-actions.ts` 一个入口；树、弹窗、容器都只抛意图。
契约与服务端口径见 `packages/api-contracts/src/master-data/category.ts` 与
`server/src/modules/product/master-data/master-data-category.service.ts`。

## 三条体验约定（2026-11-01）

- **上级选择器是树形（NTreeSelect），不是平铺下拉**：唯一性只在同级内成立，不同父级可以
  同名；平铺时只能靠长路径串区分，扫一眼看不出隶属关系。`toParentTreeOptions()` 产出
  `{ key, label, children }`（按序号排好、排除自己与子孙防环），缩进即层级；
  顶层那条「无（作为一级大类）」是选择项、与根分类平级，不包住它们。可搜索（`filterable`），
  过滤后点节点文本即选中——e2e 的 `pickParentOption()` 按名字精确匹配节点文本。
- **删除确认先说清能不能删**：确认层给分类名 + 子分类数（树内算，`descendantCounts`）
  + 商品数（`productList` 的分类筛选按子树聚合，与服务端引用判定同口径，弹出时现查）。
  数据过期只影响文案，删不删得掉仍由服务端裁决。
- **排序有两条通路**：拖拽（同层，过滤态禁用）与 footer 的上移/下移（选定某个分类后出现，
  相邻换位后仍整组提交，排序契约要求齐全序列）。第二条通路是给触控板、远程桌面与长列表的：
  拖拽要反复滚动找落点，而且面板最窄 220px，行尾已经放不下第五个图标（垃圾桶会被右缘裁掉）。

## 虚拟列表注意

树本身是虚拟滚动（`.n-tree-node` 只渲染可视行），e2e 里 `locator.dragTo` 不可用，
用 `e2e/category-rules/support.ts` 的 `dragRow()`；选择下拉改成 `filterable` 后，
选项查找走 `pickParentOption()` 的输入过滤。
