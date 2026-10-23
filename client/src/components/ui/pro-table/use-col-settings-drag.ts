import { computed, onBeforeUnmount, type ComputedRef, type Ref } from 'vue';
import Sortable from 'sortablejs';
import type { MoveEvent } from 'sortablejs';
import { isMovable } from './col-settings-menu';
import type { PanelColumn, ZoneKey } from './col-settings-types';

// 「配置展示列」的三分区 SortableJS 内核——裸实例装配 + 拖入即拒谓词 + 松手读 DOM 终态。
// 从这里往外只剩「数据面」（props/emits 与对账提交），本文件不认识引擎与面板行渲染。

// 三分区定义（顺序即渲染顺序；pinEnabled=false 时只剩 center 一区）
const ZONE_DEFS = [
  { key: 'start', label: '固定在左侧' },
  { key: 'center', label: '未固定' },
  { key: 'end', label: '固定在右侧' },
] as const satisfies ReadonlyArray<{ key: ZoneKey; label: string }>;

export interface ColSettingsDragOptions {
  // 分区数据（宿主持有；本 hook 只读 + 松手时整体回写，不接管所有权）
  zones: Ref<Record<ZoneKey, PanelColumn[]>>;
  // 是否启用固定分区（entry 形态无固定概念；构造期定格）
  pinEnabled: () => boolean;
  // 固定可行性谓词（宿主 pinned-width cap）：跨区拖入即拒
  canPin: (key: string, pos: 'start' | 'end') => boolean;
  // 松手后数据已重建，宿主据此做对账提交（nextTick 内统一 emit）
  onCommit: () => void;
}

export interface ColSettingsDragApi {
  // 分区容器 ref 回调（按区预生成稳定引用）
  zoneRefFns: Record<ZoneKey, (el: unknown) => void>;
  // 渲染用的分区定义（pinEnabled=false 时只产 center）
  activeZones: ComputedRef<ReadonlyArray<{ key: ZoneKey; label: string }>>;
  // 过滤态禁拖（过滤子集上的重排语义歧义，行菜单通道仍可用）
  setDisabled: (disabled: boolean) => void;
}

/**
 * 不用 vue-draggable-plus：其 0.6.1 跨容器 v-model 回写有缺陷（跨列表拖拽被回写成源列表
 * move 到 newDraggableIndex——2026-10-08 最小复现定案），而 SortableJS 事件层完全正确。
 * 自管代价可控：松手读 DOM 终态重建分区（跨区项经全量 byKey 解析），Vue keyed 重渲染
 * 与 SortableJS 搬好的 DOM 同序、零跳动。
 *
 * 装配时机 = 分区容器 ref 回调：容器住 popover 内容（display-directive:if，打开才挂载），
 * 外层 onMounted 时容器不存在；ref 函数按区预生成稳定引用（内联箭头每次渲染变引用会让
 * Vue 以 null→el 重调，导致每次重渲染销毁重建 Sortable）。
 */
export function useColSettingsDrag(options: ColSettingsDragOptions): ColSettingsDragApi {
  const { zones, pinEnabled, canPin, onCommit } = options;

  const zoneEls: Partial<Record<ZoneKey, HTMLElement>> = {};
  const zoneInstances = new Map<ZoneKey, Sortable>();

  // 拖入即拒（AG Grid 同款）：跨区拖入固定分区 = 宽度 cap 预判（宿主谓词）；区内换位 =
  // DOM 序模拟最终序，墙列下标内容被改变 = 墙被挤动 → 拒（闭区间语义——旧版半开区间漏检
  // 相邻换位挤动墙列）；跨区插入/移除不改变现有列相对序，无墙约束
  function onZoneMove(evt: MoveEvent): boolean {
    const key = (evt.dragged as HTMLElement | undefined)?.dataset.key;
    const from = evt.from as HTMLElement | undefined;
    const to = evt.to as HTMLElement | undefined;
    if (!key || !from || !to) return true;
    const fromZone = from.dataset.zone as ZoneKey | undefined;
    const toZone = to.dataset.zone as ZoneKey | undefined;
    if (!fromZone || !toZone) return true;
    if (toZone !== fromZone) {
      if (toZone === 'start' || toZone === 'end') {
        if (!canPin(key, toZone)) return false;
      }
      return true;
    }
    const related = (evt.related as HTMLElement | undefined)?.dataset.key;
    if (!related) return true;
    const domKeys = Array.from(to.children)
      .map((el) => (el as HTMLElement).dataset.key)
      .filter((v): v is string => !!v);
    // cut：本次 move 的目标插入位；at：剔除被拖列后插入点前的元素数（新序中被拖列下标）
    const cut = domKeys.indexOf(related) + (evt.willInsertAfter ? 1 : 0);
    const at = domKeys
      .slice(0, Math.max(0, Math.min(cut, domKeys.length)))
      .filter((k) => k !== key).length;
    const finalKeys = domKeys.filter((k) => k !== key);
    finalKeys.splice(at, 0, key);
    const cur = zones.value[toZone];
    if (finalKeys.length !== cur.length) return true;
    for (let i = 0; i < cur.length; i++) {
      if (finalKeys[i] === cur[i]!.col.key) continue;
      if (cur[i]!.col.key === key) continue;
      if (!isMovable(cur[i]!)) return false;
    }
    return true;
  }

  // 松手：SortableJS 已把 DOM 搬到终态（跨容器亦然；onMove 拒绝的落点 DOM 未变）——读三区
  // DOM 序重建分区数组（跨区项经全量 byKey 解析；pinned 字段同步归一到所在区，行视觉立即
  // 正确而不待引擎回流），交给宿主统一对账提交
  function onZoneDrop() {
    const byKey = new Map(
      [...zones.value.start, ...zones.value.center, ...zones.value.end].map(
        (c) => [c.col.key, c] as const,
      ),
    );
    const read = (zone: ZoneKey, pinned: 'start' | 'end' | false): PanelColumn[] => {
      const el = zoneEls[zone];
      if (!el) return zones.value[zone];
      return [...el.querySelectorAll<HTMLElement>(':scope > .col-settings-row')]
        .map((r) => byKey.get(r.dataset.key ?? ''))
        .filter((c): c is PanelColumn => !!c)
        .map((c) => ({ col: c.col, pinned }));
    };
    zones.value = {
      start: read('start', 'start'),
      center: read('center', false),
      end: read('end', 'end'),
    };
    onCommit();
  }

  function ensureSortable(zone: ZoneKey) {
    const el = zoneEls[zone];
    if (!el || zoneInstances.has(zone)) return;
    zoneInstances.set(
      zone,
      Sortable.create(el, {
        group: 'pt-col-zones',
        handle: '.drag-handle',
        filter: '.is-wall',
        preventOnFilter: false,
        animation: 150,
        ghostClass: 'is-drop-slot',
        chosenClass: 'is-chosen',
        dragClass: 'is-drag-clone',
        // forceFallback + fallbackOnBody：触屏可拖；跟随指针的克隆挂 body——克隆拿不到面板
        // 子树的 --pt-* 变量（pitfalls ㉛），样式用字面量（见 col-settings-panel.css 的
        // .is-drag-clone）
        forceFallback: true,
        fallbackOnBody: true,
        fallbackTolerance: 3,
        scroll: true,
        scrollSensitivity: 20,
        scrollSpeed: 6,
        onMove: onZoneMove,
        onEnd: onZoneDrop,
      }),
    );
  }

  function makeZoneRef(zone: ZoneKey) {
    return (el: unknown) => {
      if (el instanceof HTMLElement) {
        zoneEls[zone] = el;
        ensureSortable(zone);
      } else {
        delete zoneEls[zone];
        zoneInstances.get(zone)?.destroy();
        zoneInstances.delete(zone);
      }
    };
  }

  const zoneRefFns: Record<ZoneKey, (el: unknown) => void> = {
    start: makeZoneRef('start'),
    center: makeZoneRef('center'),
    end: makeZoneRef('end'),
  };

  const activeZones = computed(() => (pinEnabled() ? [...ZONE_DEFS] : [ZONE_DEFS[1]!]));

  onBeforeUnmount(() => {
    for (const s of zoneInstances.values()) s.destroy();
    zoneInstances.clear();
  });

  function setDisabled(disabled: boolean) {
    for (const s of zoneInstances.values()) s.option('disabled', disabled);
  }

  return { zoneRefFns, activeZones, setDisabled };
}
