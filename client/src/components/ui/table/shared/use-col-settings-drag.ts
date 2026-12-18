import { computed, onBeforeUnmount, type ComputedRef, type Ref } from 'vue';
import Sortable from 'sortablejs';
import type { MoveEvent } from 'sortablejs';
import { isMovable } from './col-settings-menu';
import type { PanelColumn, ZoneKey } from './col-settings-types';

const ZONE_DEFS = [
  { key: 'left', label: '固定在左侧' },
  { key: 'center', label: '未固定' },
  { key: 'right', label: '固定在右侧' },
] as const satisfies ReadonlyArray<{ key: ZoneKey; label: string }>;

export interface ColSettingsDragOptions {
  zones: Ref<Record<ZoneKey, PanelColumn[]>>;
  pinEnabled: () => boolean;
  canPin: (key: string, zone: 'left' | 'right') => boolean;
  onCommit: () => void;
}

export interface ColSettingsDragApi {
  zoneRefFns: Record<ZoneKey, (el: unknown) => void>;
  activeZones: ComputedRef<ReadonlyArray<{ key: ZoneKey; label: string }>>;
  setDisabled: (disabled: boolean) => void;
}

export function useColSettingsDrag(options: ColSettingsDragOptions): ColSettingsDragApi {
  const { zones, pinEnabled, canPin, onCommit } = options;

  const zoneEls: Partial<Record<ZoneKey, HTMLElement>> = {};
  const zoneInstances = new Map<ZoneKey, Sortable>();

  function onZoneMove(evt: MoveEvent): boolean {
    const key = (evt.dragged as HTMLElement | undefined)?.dataset.key;
    const from = evt.from as HTMLElement | undefined;
    const to = evt.to as HTMLElement | undefined;
    if (!key || !from || !to) return true;
    const fromZone = from.dataset.zone as ZoneKey | undefined;
    const toZone = to.dataset.zone as ZoneKey | undefined;
    if (!fromZone || !toZone) return true;
    if (toZone !== fromZone) {
      if (toZone === 'left' || toZone === 'right') {
        if (!canPin(key, toZone)) return false;
      }
      return true;
    }
    const related = (evt.related as HTMLElement | undefined)?.dataset.key;
    if (!related) return true;
    const domKeys = Array.from(to.children)
      .map((el) => (el as HTMLElement).dataset.key)
      .filter((v): v is string => !!v);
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

  function onZoneDrop() {
    const byKey = new Map(
      [...zones.value.left, ...zones.value.center, ...zones.value.right].map((c) => [c.col.key, c] as const),
    );
    const read = (zone: ZoneKey, pinned: 'left' | 'right' | false): PanelColumn[] => {
      const el = zoneEls[zone];
      if (!el) return zones.value[zone];
      return [...el.querySelectorAll<HTMLElement>(':scope > .col-settings-row')]
        .map((row) => byKey.get(row.dataset.key ?? ''))
        .filter((c): c is PanelColumn => !!c)
        .map((c) => ({ col: c.col, pinned }));
    };
    zones.value = {
      left: read('left', 'left'),
      center: read('center', false),
      right: read('right', 'right'),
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
    left: makeZoneRef('left'),
    center: makeZoneRef('center'),
    right: makeZoneRef('right'),
  };

  const activeZones = computed(() => (pinEnabled() ? [...ZONE_DEFS] : [ZONE_DEFS[1]!]));

  onBeforeUnmount(() => {
    for (const instance of zoneInstances.values()) instance.destroy();
    zoneInstances.clear();
  });

  function setDisabled(disabled: boolean) {
    for (const instance of zoneInstances.values()) instance.option('disabled', disabled);
  }

  return { zoneRefFns, activeZones, setDisabled };
}
