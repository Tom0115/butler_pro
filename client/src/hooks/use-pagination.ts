import { useState } from 'react';
import type { TablePaginationConfig } from 'antd';

/**
 * 列表页分页状态 + AntD Table pagination 配置（showSizeChanger / "共 X 条" 全局统一口径）。
 * 筛选条件变更后调 reset() 回到第 1 页。
 */
export function usePagination(defaultPageSize = 20) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);

  const reset = () => setPage(1);

  /** Table pagination 属性：传入数据总条数 */
  const pagination = (total: number): TablePaginationConfig => ({
    current: page,
    pageSize,
    total,
    showSizeChanger: true,
    showTotal: (t) => `共 ${t} 条`,
    onChange: (p, ps) => {
      setPage(p);
      setPageSize(ps);
    },
  });

  return { page, pageSize, setPage, setPageSize, reset, pagination };
}
