import type { PanelColumn, PanelLayout, ZoneKey } from './col-settings-types';

// 「配置展示列」三分区切分与提交对账——纯函数层（无 Vue 依赖，node 原生可测）。
//
// 三轮交互的语义全部压在这两个函数上：
//   props.columns（当前态）--splitZones--> 三桶（渲染源）
//   zones（用户拖拽/菜单后的意图）--layoutOf--> 提交载荷
//   提交前 sameLayout(props 当前态, 意图) 为真即跳过（防「无变化 emit → 引擎写 → props 回流」空转）

export interface SplitZonesResult {
  // 三桶（渲染用；center 桶即「未固定」）
  lists: Record<ZoneKey, PanelColumn[]>;
  // 同一次遍历产出的 keys 布局（对账用，避免二次 map）
  layout: PanelLayout;
}

// 按 pinned 分桶。桶内序 = 入参序（入参序已是「pinning 数组序 / columnOrder 生效序」，
// 由引擎的 panelColumns 给出；本函数不重排）
export function splitZones(cols: readonly PanelColumn[]): SplitZonesResult {
  const lists: Record<ZoneKey, PanelColumn[]> = { start: [], center: [], end: [] };
  for (const c of cols) {
    if (c.pinned === 'start') lists.start.push(c);
    else if (c.pinned === 'end') lists.end.push(c);
    else lists.center.push(c);
  }
  return { lists, layout: layoutOf(lists) };
}

// 三桶 → 提交载荷。**按分区数组位置取 keys（位置 = DOM = 用户意图），不按 item.pinned
// 重切**——拖拽松手到引擎回流前，item.pinned 还是旧值，重切会把刚拖进固定区的列又归回
// 中心区（这是三分区模型唯一的时序陷阱，改动此处前先读 e2e 的「拖列跨区即固定」用例）
export function layoutOf(zones: Record<ZoneKey, readonly PanelColumn[]>): PanelLayout {
  return {
    start: zones.start.map((c) => c.col.key),
    center: zones.center.map((c) => c.col.key),
    end: zones.end.map((c) => c.col.key),
  };
}

// 布局判等：key 身份比较，分隔符用 \u0000（列 key 不可能含它，避开 join(',') 的
// 「a,b」与「a」+「b」碰撞类漏判）
export function sameLayout(a: PanelLayout, b: PanelLayout): boolean {
  const eq = (x: readonly string[], y: readonly string[]) => x.join('\u0000') === y.join('\u0000');
  return eq(a.start, b.start) && eq(a.center, b.center) && eq(a.end, b.end);
}
