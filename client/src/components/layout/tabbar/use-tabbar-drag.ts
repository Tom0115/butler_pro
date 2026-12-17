import { nextTick, onBeforeUnmount, onMounted, ref, type Ref } from 'vue';
import Sortable from 'sortablejs';
import type { MoveEvent, SortableEvent } from 'sortablejs';
import { tabIdentityOf, useTabbarStore } from '@/stores/tabbar';
import {
  TAB_CLOSE_FILTER_SELECTOR,
  TAB_DRAGGABLE_SELECTOR,
  TAB_FALLBACK_CLASS,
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
  let dragStartNodes: HTMLElement[] = [];
  let dragStartIndex = -1;

  function syncStripToStore() {
    const el = stripRef.value;
    if (!el) return;
    const nodes = tabNodesOf(el);
    const expected = store.tabs.map(tabIdentityOf);
    const expectedSet = new Set(expected);
    const matches =
      nodes.length === expected.length &&
      expected.every((identity, index) => tabIdentityOfElement(nodes[index]!) === identity);
    if (matches) return;
    const nodeById = new Map(nodes.map((node) => [tabIdentityOfElement(node), node]));
    for (const identity of expected) {
      const node = nodeById.get(identity);
      if (node) el.appendChild(node);
    }
    for (const node of tabNodesOf(el)) {
      const identity = tabIdentityOfElement(node);
      if (identity && !expectedSet.has(identity)) node.remove();
    }
  }

  function revertDraggedItem(el: HTMLElement | null, item: HTMLElement) {
    if (!el || dragStartIndex < 0 || !el.contains(item)) return;
    const anchor = dragStartNodes
      .slice(dragStartIndex + 1)
      .find((node) => node !== item && el.contains(node));
    el.insertBefore(item, anchor ?? null);
  }

  function resetDragging() {
    dragging.value = false;
  }

  function onMove(evt: MoveEvent): boolean | undefined {
    if (isTabAffixElement(evt.related)) return false;
    return undefined;
  }

  function onEnd(evt: SortableEvent) {
    dragging.value = false;
    const el = stripRef.value;
    const draggedIdentity = tabIdentityOfElement(evt.item);
    const domIdentities = el ? tabNodesOf(el).map(tabIdentityOfElement) : [];
    revertDraggedItem(el, evt.item);
    if (el && draggedIdentity) {
      const currentIdentities = store.tabs.map(tabIdentityOf);
      const currentSet = new Set(currentIdentities);
      const complete =
        domIdentities.length === currentIdentities.length &&
        new Set(domIdentities).size === domIdentities.length &&
        domIdentities.every((identity) => currentSet.has(identity));
      if (complete) {
        const from = currentIdentities.indexOf(draggedIdentity);
        const to = domIdentities.indexOf(draggedIdentity);
        if (from >= 0 && to >= 0 && from !== to) store.moveTab(from, to);
      }
    }
    dragStartNodes = [];
    dragStartIndex = -1;
    void nextTick(syncStripToStore);
  }

  onMounted(() => {
    window.addEventListener('blur', resetDragging);
    const el = stripRef.value;
    if (!el) return;
    sortable = Sortable.create(el, {
      direction: 'horizontal',
      draggable: TAB_DRAGGABLE_SELECTOR,
      filter: TAB_CLOSE_FILTER_SELECTOR,
      preventOnFilter: false,
      forceFallback: true,
      fallbackOnBody: true,
      fallbackTolerance: 4,
      fallbackClass: TAB_FALLBACK_CLASS,
      animation: 150,
      ghostClass: TAB_GHOST_CLASS,
      scroll: true,
      scrollSensitivity: 48,
      scrollSpeed: 15,
      onStart: (evt) => {
        dragStartNodes = tabNodesOf(el);
        dragStartIndex = dragStartNodes.indexOf(evt.item);
        dragging.value = true;
      },
      onMove,
      onEnd,
    });
  });

  onBeforeUnmount(() => {
    window.removeEventListener('blur', resetDragging);
    sortable?.destroy();
    sortable = null;
  });

  return { dragging };
}
