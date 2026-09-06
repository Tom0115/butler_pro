import { readonly, ref, watch, type Ref } from 'vue';

/** 输入防抖（M2 通用验收：列表搜索 300ms 防抖）。源可为 ref/computed。 */
export function useDebounced<T>(source: Ref<T>, delay = 300): Readonly<Ref<T>> {
  const debounced = ref(source.value) as Ref<T>;
  let timer: number | undefined;
  watch(source, (v) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      debounced.value = v;
    }, delay);
  });
  return readonly(debounced) as Readonly<Ref<T>>;
}
