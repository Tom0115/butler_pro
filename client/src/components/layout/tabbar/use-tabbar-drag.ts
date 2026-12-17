import { nextTick, onBeforeUnmount, onMounted, ref, type Ref } from 'vue';
import Sortable from 'sortablejs';
import type { MoveEvent, SortableEvent } from 'sortablejs';
import { tabIdentityOf, useTabbarStore } from '@/stores/tabbar';
import {
  TAB_CLOSE_FILTER_SELECTOR,
  TAB_DRAGGABLE_SELECTOR,
  TAB_GHOST_CLASS,
  isTabAffixElement,
  isTabGhostElement,
  isTabItemElement,
  tabIdentityOfElement,
} from './tabbar-dom';

function tabNodesOf(el: HTMLElement): HTMLElement[] {
  return Array.from(el.children).filter(
    (child): child is HTMLElement => isTabItemElement(child) && !isTabGhostElement(child),
  );
}

export function useTabbarDrag(stripRef: Ref<HTMLElement | null>) {
  const store = useTabbarStore();
  const dragging = ref(false);
  let sortable: Sortable | null = null;

  function syncStripToStore() {
    const el = stripRef.value;
    if (!el) return;
    const nodes = tabNodesOf(el);
    const expected = store.tabs.map(tabIdentityOf);
    const nodeById = new Map(nodes.map((node) => [tabIdentityOfElement(node), node]));
    const matches =
      nodes.length === expected.length &&
      expected.every((identity, index) => tabIdentityOfElement(nodes[index]!) === identity);
    if (matches) return;
    for (const identity of expected) {
      const node = nodeById.get(identity);
      if (node) el.appendChild(node);
    }
  }

  function onMove(evt: MoveEvent): boolean | undefined {
    if (isTabAffixElement(evt.dragged)) return false;
    if (isTabAffixElement(evt.related)) return false;
    return undefined;
  }

  function onEnd(evt: SortableEvent) {
    dragging.value = false;
    const el = stripRef.value;
    const draggedIdentity = tabIdentityOfElement(evt.item);
    if (el && draggedIdentity) {
      const domIdentities = tabNodesOf(el).map(tabIdentityOfElement);
      const currentIdentities = store.tabs.map(tabIdentityOf);
      const complete =
        domIdentities.length === currentIdentities.length &&
        new Set(domIdentities).size === domIdentities.length &&
        domIdentities.every((identity) => currentIdentities.includes(identity));
      if (complete) {
        const from = currentIdentities.indexOf(draggedIdentity);
        const to = domIdentities.indexOf(draggedIdentity);
        if (from >= 0 && to >= 0 && from !== to) store.moveTab(from, to);
      }
    }
    void nextTick(syncStripToStore);
  }

  onMounted(() => {
    const el = stripRef.value;
    if (!el) return;
    sortable = Sortable.create(el, {
      direction: 'horizontal',
      draggable: TAB_DRAGGABLE_SELECTOR,
      filter: TAB_CLOSE_FILTER_SELECTOR,
      preventOnFilter: false,
      animation: 150,
      ghostClass: TAB_GHOST_CLASS,
      scroll: true,
      scrollSensitivity: 48,
      scrollSpeed: 15,
      onStart: () => {
        dragging.value = true;
      },
      onMove,
      onEnd,
    });
  });

  onBeforeUnmount(() => {
    sortable?.destroy();
    sortable = null;
  });

  return { dragging };
}
