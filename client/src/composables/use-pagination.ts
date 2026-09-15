import type { DataTablePaginationConfig } from '@/components/ui/data-table';

/**
 * 列表页分页状态 + DataTable 受控分页配置（showSizeChanger / "共 X 条" 全局统一口径）。
 * 筛选条件变更后调 reset() 回到第 1 页。
 * page/pageSize 为 ref：查询参数请经 computed 消费，保证 vue-query 按 page 变化重新请求。
 */
export function usePagination(defaultPageSize = 20) {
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

  /** 受控分页配置：传入数据总条数；配置形态与 DataTable 受控分页直接兼容 */
  const pagination = (total: number): DataTablePaginationConfig => ({
    current: page.value,
    pageSize: pageSize.value,
    total,
    showSizeChanger: true,
    showTotal: (t) => `共 ${t} 条`,
    onChange: (p, ps) => {
      page.value = p;
      pageSize.value = ps;
    },
  });

  return { page, pageSize, setPage, setPageSize, reset, pagination };
}
