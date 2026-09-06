import { useState } from 'react';
import { App, Button, Input, Popconfirm, Select, Space, Tag, Typography } from 'antd';
import type { ICellRendererParams } from 'ag-grid-community';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { USER_STATUS } from '@butler/api-contracts';
import type { UserDto } from '@butler/api-contracts';
import { systemApi } from '../../api/system';
import { AgTable, type AgTableColumn } from '../../components/ag-table';
import { useAuthStore } from '../../store/auth';
import { UserEditModal, type UserEditTarget } from './user-edit-modal';
import { UserResetPasswordModal } from './user-reset-password-modal';

/** 用户管理（M1）：新增/编辑/重置密码/启停（本人不可停用） */
export default function UserManagePage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const me = useAuthStore((s) => s.user);

  const [search, setSearch] = useState<{ username?: string; name?: string; status?: 'enabled' | 'disabled' }>({});
  const [editing, setEditing] = useState<UserEditTarget | null>(null); // null=关闭, id=0 表示新增
  const [resetTarget, setResetTarget] = useState<UserDto | null>(null);

  // 查询条件在点"查询"时才并入 params（输入不即时触发请求）
  const [params, setParams] = useState<{ page: number; pageSize: number; username?: string; name?: string; status?: 'enabled' | 'disabled' }>({
    page: 1,
    pageSize: 10,
  });

  const listQuery = useQuery({
    queryKey: ['system', 'users', params],
    queryFn: () => systemApi.userList(params),
  });
  const roleQuery = useQuery({
    queryKey: ['system', 'roleOptions'],
    queryFn: () => systemApi.roleOptions(),
  });

  const toggleMut = useMutation({
    mutationFn: (id: number) => systemApi.userToggleStatus({ id }),
    onSuccess: () => {
      message.success('操作成功');
      refresh();
    },
  });

  function refresh() {
    queryClient.invalidateQueries({ queryKey: ['system', 'users'] });
  }

  function submitSearch() {
    setParams((p) => ({ ...p, page: 1, ...search }));
  }

  const roleOptions = (roleQuery.data?.list ?? []).map((r) => ({
    value: r.id,
    label: r.name,
  }));

  const columns: AgTableColumn<UserDto>[] = [
    { field: 'username', headerName: '用户名', width: 120 },
    { field: 'name', headerName: '姓名', width: 120 },
    { field: 'roleName', headerName: '角色', width: 100 },
    {
      field: 'status',
      headerName: '状态',
      width: 90,
      cellRenderer: (p: ICellRendererParams<UserDto, UserDto['status']>) =>
        p.value === USER_STATUS.ENABLED ? (
          <Tag color="green">启用</Tag>
        ) : (
          <Tag color="red">停用</Tag>
        ),
    },
    {
      field: 'lastLoginAt',
      headerName: '最近登录',
      width: 170,
      valueFormatter: (p) => p.value ?? '—',
    },
    { field: 'remark', headerName: '备注', flex: 1, minWidth: 120, tooltipField: 'remark' },
    {
      colId: 'actions',
      headerName: '操作',
      width: 210,
      pinned: 'right',
      cellRenderer: (p: ICellRendererParams<UserDto>) => {
        const record = p.data;
        if (!record) return null;
        return (
          <Space size={4}>
            <Button
              type="link"
              size="small"
              onClick={() =>
                setEditing({
                  id: record.id,
                  username: record.username,
                  name: record.name,
                  roleId: record.roleId,
                  remark: record.remark ?? undefined,
                })
              }
            >
              编辑
            </Button>
            <Button type="link" size="small" onClick={() => setResetTarget(record)}>
              重置密码
            </Button>
            {record.id !== me?.id &&
              (record.status === USER_STATUS.ENABLED ? (
                <Popconfirm
                  title="停用后该账号将无法登录，确认停用？"
                  onConfirm={() => toggleMut.mutate(record.id)}
                >
                  <Button type="link" size="small" danger>
                    停用
                  </Button>
                </Popconfirm>
              ) : (
                <Popconfirm title="确认恢复启用该账号？" onConfirm={() => toggleMut.mutate(record.id)}>
                  <Button type="link" size="small">
                    启用
                  </Button>
                </Popconfirm>
              ))}
          </Space>
        );
      },
    },
  ];

  return (
    <div className="fill-page">
      <Typography.Title level={4}>用户管理</Typography.Title>
      <div style={{ marginBottom: 16, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Input
          placeholder="用户名"
          style={{ width: 160 }}
          allowClear
          onChange={(e) => setSearch((s) => ({ ...s, username: e.target.value || undefined }))}
        />
        <Input
          placeholder="姓名"
          style={{ width: 160 }}
          allowClear
          onChange={(e) => setSearch((s) => ({ ...s, name: e.target.value || undefined }))}
        />
        <Select
          placeholder="状态"
          style={{ width: 120 }}
          allowClear
          options={[
            { value: USER_STATUS.ENABLED, label: '启用' },
            { value: USER_STATUS.DISABLED, label: '停用' },
          ]}
          onChange={(v) => setSearch((s) => ({ ...s, status: v }))}
        />
        <Button type="primary" icon={<ReloadOutlined />} onClick={submitSearch}>
          查询
        </Button>
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => setEditing({ id: 0, username: '', name: '', roleId: roleOptions[0]?.value ?? 0 })}
        >
          新增用户
        </Button>
      </div>

      <AgTable<UserDto>
        rowKey="id"
        persistenceKey="system.user"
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

      <UserEditModal editing={editing} onClose={() => setEditing(null)} />
      <UserResetPasswordModal target={resetTarget} onClose={() => setResetTarget(null)} />
    </div>
  );
}
