import { useState } from 'react';
import { Button, DatePicker, Select, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import type dayjs from 'dayjs';
import { LOG_MODULE_OPTIONS } from '@butler/api-contracts';
import type { LogDto } from '@butler/api-contracts';
import { systemApi } from '../../api/system';
import { AgTable, type AgTableColumn } from '../../components/ag-table';

interface ListParams {
  page: number;
  pageSize: number;
  module?: string;
  startDate?: string;
  endDate?: string;
}

export default function OperationLogPage() {
  const [params, setParams] = useState<ListParams>({ page: 1, pageSize: 20 });
  const [module, setModule] = useState<string | undefined>();
  const [range, setRange] = useState<[dayjs.Dayjs | null, dayjs.Dayjs | null] | null>(null);

  const listQuery = useQuery({
    queryKey: ['system', 'logs', params],
    queryFn: () => systemApi.logList(params),
  });

  const columns: AgTableColumn<LogDto>[] = [
    { field: 'createdAt', headerName: '时间', width: 170 },
    { field: 'username', headerName: '操作人', width: 110 },
    { field: 'moduleName', headerName: '模块', width: 90 },
    { field: 'actionName', headerName: '动作', width: 120 },
    {
      field: 'targetDesc',
      headerName: '对象',
      flex: 1,
      minWidth: 140,
      tooltipField: 'targetDesc',
      valueFormatter: (p) => p.value ?? '—',
    },
    { field: 'ip', headerName: 'IP', width: 130 },
    {
      field: 'detail',
      headerName: '详情',
      width: 110,
      cellRenderer: (p: ICellRendererParams<LogDto, string | null>) =>
        p.value ? (
          <Typography.Paragraph
            copyable={{ text: p.value }}
            style={{ marginBottom: 0 }}
            ellipsis={{ rows: 1, expandable: true, symbol: '查看' }}
          >
            <code style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>{p.value}</code>
          </Typography.Paragraph>
        ) : (
          '—'
        ),
    },
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>操作日志</Typography.Title>
      <div style={{ marginBottom: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Select
          placeholder="模块"
          style={{ width: 140 }}
          allowClear
          options={LOG_MODULE_OPTIONS}
          value={module}
          onChange={setModule}
        />
        <DatePicker.RangePicker
          value={range}
          onChange={(v) => setRange(v as [dayjs.Dayjs | null, dayjs.Dayjs | null] | null)}
        />
        <Button
          type="primary"
          icon={<ReloadOutlined />}
          onClick={() =>
            setParams((p) => ({
              ...p,
              page: 1,
              module,
              startDate: range?.[0] ? range[0].format('YYYY-MM-DD') : undefined,
              endDate: range?.[1] ? range[1].format('YYYY-MM-DD') : undefined,
            }))
          }
        >
          查询
        </Button>
      </div>

      <AgTable<LogDto>
        rowKey="id"
        persistenceKey="system.log"
        columns={columns}
        rowData={listQuery.data?.list}
        loading={listQuery.isFetching}
        pagination={{
          current: params.page,
          pageSize: params.pageSize,
          total: listQuery.data?.total ?? 0,
          showSizeChanger: true,
          showTotal: (t) => `共 ${t} 条`,
          onChange: (page, pageSize) => setParams((p) => ({ ...p, page, pageSize })),
        }}
      />
    </div>
  );
}
