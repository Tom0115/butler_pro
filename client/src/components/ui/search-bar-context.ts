import type { InjectionKey, Ref } from 'vue';

/** SearchBar ↔ SearchBarFilters 成对组件通信键：展开态只读视图（由 SearchBar provide） */
export const SEARCH_BAR_OPEN_KEY: InjectionKey<Readonly<Ref<boolean>>> = Symbol(
  'searchbar-open',
);
