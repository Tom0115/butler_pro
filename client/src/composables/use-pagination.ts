import { DEFAULT_PAGE_SIZE } from '@/utils/pagination';

/**
 * 列表页分页状态（ProTable remote 分页对接）：page/pageSize 为 ref，经 v-model:page /
 * v-model:page-size 与 `<pro-table remote :pagination="{ mode: 'remote', total }">` 双向接线；
 * 查询参数经 computed 消费 ref，保证 vue-query 按 page 变化重新请求。
 * 筛选条件变更后调 reset() 回到第 1 页。默认页大小取契约包默认值（不另写字面量）。
 */
export function usePagination(defaultPageSize = DEFAULT_PAGE_SIZE) {
  const page = ref(1);
  const pageSize = ref(defaultPageSize);

  const reset = () => {
    page.value = 1;
  };
  const setPage = (p: number) => {
    page.value = p;
  };
  const setPageSize = (ps: number) => {
    pageSize.value = ps;
  };

  return { page, pageSize, setPage, setPageSize, reset };
}
