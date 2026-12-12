import { ref } from 'vue';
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

  // 末页序号：total 为 0 时仍算第 1 页（空表停在第 1 页，不是第 0 页）
  const pageCount = (total: number) => Math.max(1, Math.ceil(total / pageSize.value));

  // 页码回收（2026-10-29）：删行/批量删除后 total 变小，当前页可能已越界——服务端照单执行
  // skip=(page-1)*pageSize 会返回空数组，而分页条仍写「共 N 条」，看着像数据丢了。
  // 用 total 反推末页并拉回；只减不增（否则会与翻页请求互相抖动）。total 未知（首屏无数据）
  // 时不动作。服务端分页的列表才需要调用，本地分页不用。
  const clampTo = (total: number | undefined) => {
    if (total == null) return;
    page.value = Math.min(page.value, pageCount(total));
  };

  return { page, pageSize, setPage, setPageSize, reset, pageCount, clampTo };
}
