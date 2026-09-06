import { useState } from 'react';
import type { AgTablePaginationConfig } from '../components/ag-table';

/**
 * 列表页分页状态 + AgTable 受控分页配置（showSizeChanger / "共 X 条" 全局统一口径）。
 * 筛选条件变更后调 reset() 回到第 1 页。
 */
export function usePagination(defaultPageSize = 20) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);

  const reset = () => setPage(1);

  /** 受控分页配置：传入数据总条数；配置形态同时兼容 antd Table pagination */
  const pagination = (total: number): AgTablePaginationConfig => ({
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
