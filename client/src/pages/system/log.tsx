import { useState } from 'react';
import { Button, DatePicker, Select, Table, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import type dayjs from 'dayjs';
import type { LogDto } from '@butler/api-contracts';
import { systemApi } from '../../api/system';

interface ListParams {
  page: number;
  pageSize: number;
  module?: string;
  startDate?: string;
  endDate?: string;
}

const MODULE_OPTIONS = [
  { value: 'auth', label: '认证' },
  { value: 'system', label: '系统' },
  { value: 'product', label: '基础资料' },
  { value: 'purchase', label: '采购' },
  { value: 'sale', label: '销售' },
  { value: 'inventory', label: '库存' },
  { value: 'fund', label: '资金' },
];

export default function OperationLogPage() {
  const [params, setParams] = useState<ListParams>({ page: 1, pageSize: 20 });
  const [module, setModule] = useState<string | undefined>();
  const [range, setRange] = useState<[dayjs.Dayjs | null, dayjs.Dayjs | null] | null>(null);

  const listQuery = useQuery({
    queryKey: ['system', 'logs', params],
    queryFn: () => systemApi.logList(params),
  });

  const columns: ColumnsType<LogDto> = [
    { title: '时间', dataIndex: 'createdAt', width: 170 },
    { title: '操作人', dataIndex: 'username', width: 110 },
    { title: '模块', dataIndex: 'moduleName', width: 90 },
    { title: '动作', dataIndex: 'actionName', width: 120 },
    { title: '对象', dataIndex: 'targetDesc', ellipsis: true, render: (v) => v ?? '—' },
    { title: 'IP', dataIndex: 'ip', width: 130 },
    {
      title: '详情',
      dataIndex: 'detail',
      width: 80,
      render: (v: string | null) =>
        v ? (
          <Typography.Paragraph
            copyable={{ text: v }}
            style={{ marginBottom: 0 }}
            ellipsis={{ rows: 1, expandable: true, symbol: '查看' }}
          >
            <code style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>{v}</code>
          </Typography.Paragraph>
        ) : (
          '—'
        ),
    },
  ];

  return (
    <div>
      <Typography.Title level={4}>操作日志</Typography.Title>
      <div style={{ marginBottom: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Select
          placeholder="模块"
          style={{ width: 140 }}
          allowClear
          options={MODULE_OPTIONS}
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

      <Table<LogDto>
        rowKey="id"
        columns={columns}
        dataSource={listQuery.data?.list ?? []}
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
