# 商品分类面板（client/src/pages/product/category）

服务端动作只有 `use-category-actions.ts` 一个入口；树、弹窗、容器都只抛意图。
契约与服务端口径见 `packages/api-contracts/src/master-data/category.ts` 与
`server/src/modules/product/master-data/master-data-category.service.ts`。

## 三条体验约定（2026-11-01）

- **上级分类下拉显示层级路径**：唯一性只在同级内成立，不同父级可以同名；只显示裸名字时
  两个「开关」无法区分。`parentCandidates()` 返回 `path`（`一级 / 二级 / 本级`），下拉
  `filterable`，输入名字即可过滤。改这里时保住"路径末段 = 名字"这个形状，e2e 的
  `pickParentOption()` 按它匹配。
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
