import { useEffect, useState } from 'react';
import {
  App,
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { USER_STATUS } from '@butler/api-contracts';
import type { UserCreateDto, UserDto, UserUpdateDto } from '@butler/api-contracts';
import { systemApi } from '../../api/system';
import { useAuthStore } from '../../store/auth';

interface ListParams {
  page: number;
  pageSize: number;
  username?: string;
  name?: string;
  status?: 'enabled' | 'disabled';
}

interface EditShape {
  id: number;
  username: string;
  name: string;
  roleId: number;
  remark?: string;
}

export default function UserManagePage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const me = useAuthStore((s) => s.user);
  const [form] = Form.useForm();
  const [resetForm] = Form.useForm();

  const [params, setParams] = useState<ListParams>({ page: 1, pageSize: 10 });
  const [search, setSearch] = useState<{ username?: string; name?: string; status?: 'enabled' | 'disabled' }>({});
  const [editing, setEditing] = useState<EditShape | null>(null); // null=关闭, id=0 表示新增
  const [resetTarget, setResetTarget] = useState<UserDto | null>(null);

  // 弹窗表单回显不能靠 initialValues：form store 在页面存活期间不随弹窗销毁清空，
  // 重开弹窗时旧值会覆盖新 initialValues，导致编辑任何行都回显上一次打开的那条。
  // 打开时 resetFields 清残留，再 setFieldsValue 灌入当前行。
  useEffect(() => {
    if (!editing) return;
    form.resetFields();
    form.setFieldsValue({ name: editing.name, roleId: editing.roleId, remark: editing.remark });
  }, [editing, form]);
  // 重置密码弹窗同理：不清理会残留上一次输入的密码
  useEffect(() => {
    if (!resetTarget) return;
    resetForm.resetFields();
  }, [resetTarget, resetForm]);

  const listQuery = useQuery({
    queryKey: ['system', 'users', params],
    queryFn: () => systemApi.userList(params),
  });
  const roleQuery = useQuery({
    queryKey: ['system', 'roleOptions'],
    queryFn: () => systemApi.roleOptions(),
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['system', 'users'] });

  const createMut = useMutation({
    mutationFn: (dto: UserCreateDto) => systemApi.userCreate(dto),
    onSuccess: () => {
      message.success('新增用户成功');
      setEditing(null);
      refresh();
    },
  });
  const updateMut = useMutation({
    mutationFn: (dto: UserUpdateDto) => systemApi.userUpdate(dto),
    onSuccess: () => {
      message.success('保存成功');
      setEditing(null);
      refresh();
    },
  });
  const resetMut = useMutation({
    mutationFn: (args: { id: number; newPassword: string }) =>
      systemApi.userResetPassword(args),
    onSuccess: () => {
      message.success('密码已重置，用户下次登录须修改');
      setResetTarget(null);
      refresh();
    },
  });
  const toggleMut = useMutation({
    mutationFn: (id: number) => systemApi.userToggleStatus({ id }),
    onSuccess: () => {
      message.success('操作成功');
      refresh();
    },
  });

  const roleOptions = (roleQuery.data?.list ?? []).map((r) => ({
    value: r.id,
    label: r.name,
  }));

  function submitSearch() {
    setParams((p) => ({ ...p, page: 1, ...search }));
  }

  const columns: ColumnsType<UserDto> = [
    { title: '用户名', dataIndex: 'username', width: 120 },
    { title: '姓名', dataIndex: 'name', width: 120 },
    { title: '角色', dataIndex: 'roleName', width: 100 },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (s: UserDto['status']) =>
        s === USER_STATUS.ENABLED ? (
          <Tag color="green">启用</Tag>
        ) : (
          <Tag color="red">停用</Tag>
        ),
    },
    {
      title: '最近登录',
      dataIndex: 'lastLoginAt',
      width: 170,
      render: (v: string | null) => v ?? '—',
    },
    { title: '备注', dataIndex: 'remark', ellipsis: true },
    {
      title: '操作',
      key: 'actions',
      width: 210,
      render: (_, record) => (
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
      ),
    },
  ];

  return (
    <div>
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

      <Table<UserDto>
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

      {/* 新增 / 编辑 */}
      <Modal
        title={editing?.id ? `编辑用户：${editing.username}` : '新增用户'}
        open={!!editing}
        onCancel={() => setEditing(null)}
        confirmLoading={createMut.isPending || updateMut.isPending}
        forceRender
        onOk={() => form.submit()}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(values) => {
            if (editing?.id) {
              updateMut.mutate({
                id: editing.id,
                name: values.name,
                roleId: values.roleId,
                remark: values.remark,
              });
            } else {
              createMut.mutate({
                username: values.username,
                name: values.name,
                password: values.password,
                roleId: values.roleId,
                remark: values.remark,
              });
            }
          }}
        >
          {editing?.id ? (
            <Form.Item label="用户名">
              <Input value={editing.username} disabled />
            </Form.Item>
          ) : (
            <Form.Item
              name="username"
              label="用户名"
              rules={[
                { required: true, message: '请输入用户名' },
                { min: 2, message: '用户名至少 2 位' },
              ]}
            >
              <Input placeholder="登录账号" />
            </Form.Item>
          )}
          <Form.Item name="name" label="姓名" rules={[{ required: true, message: '请输入姓名' }]}>
            <Input />
          </Form.Item>
          {!editing?.id && (
            <Form.Item
              name="password"
              label="初始密码"
              rules={[
                { required: true, message: '请输入初始密码' },
                { min: 6, message: '密码至少 6 位' },
              ]}
            >
              <Input.Password />
            </Form.Item>
          )}
          <Form.Item name="roleId" label="角色" rules={[{ required: true, message: '请选择角色' }]}>
            <Select options={roleOptions} placeholder="选择角色" />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={2} maxLength={200} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 重置密码 */}
      <Modal
        title={`重置密码：${resetTarget?.username ?? ''}`}
        open={!!resetTarget}
        onCancel={() => setResetTarget(null)}
        confirmLoading={resetMut.isPending}
        forceRender
        onOk={() => resetForm.submit()}
      >
        <Typography.Paragraph type="warning" style={{ marginBottom: 12 }}>
          重置后用户下次登录须修改密码。
        </Typography.Paragraph>
        <Form
          form={resetForm}
          layout="vertical"
          onFinish={(values) => {
            if (resetTarget) resetMut.mutate({ id: resetTarget.id, newPassword: values.newPassword });
          }}
        >
          <Form.Item
            name="newPassword"
            label="新密码"
            rules={[
              { required: true, message: '请输入新密码' },
              { min: 6, message: '密码至少 6 位' },
            ]}
          >
            <Input.Password />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
