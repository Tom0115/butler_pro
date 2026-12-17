import { nextTick, onBeforeUnmount, onMounted, ref, type Ref } from 'vue';
import Sortable from 'sortablejs';
import type { MoveEvent, SortableEvent } from 'sortablejs';
import { tabIdentityOf, useTabbarStore } from '@/stores/tabbar';

function isAffixElement(value: unknown): boolean {
  return value instanceof HTMLElement && value.dataset.tabAffix === 'true';
}

function tabNodesOf(el: HTMLElement): HTMLElement[] {
  return Array.from(el.children).filter(
    (child): child is HTMLElement =>
      child instanceof HTMLElement &&
      child.dataset.tabItem === 'true' &&
      !child.classList.contains('tab-ghost'),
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
    const nodeById = new Map(nodes.map((node) => [node.dataset.tabIdentity ?? '', node]));
    const matches =
      nodes.length === expected.length &&
      expected.every((identity, index) => nodes[index]?.dataset.tabIdentity === identity);
    if (matches) return;
    for (const identity of expected) {
      const node = nodeById.get(identity);
      if (node) el.appendChild(node);
    }
  }

  function onMove(evt: MoveEvent): boolean | undefined {
    if (isAffixElement(evt.dragged)) return false;
    if (isAffixElement(evt.related)) return false;
    return undefined;
  }

  function onEnd(evt: SortableEvent) {
    dragging.value = false;
    const el = stripRef.value;
    const draggedIdentity = evt.item.dataset.tabIdentity;
    if (el && draggedIdentity) {
      const domIdentities = tabNodesOf(el).map((node) => node.dataset.tabIdentity ?? '');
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
      draggable: '[data-tab-item="true"]:not([data-tab-affix="true"])',
      filter: '.tab-close',
      preventOnFilter: false,
      animation: 150,
      ghostClass: 'tab-ghost',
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
