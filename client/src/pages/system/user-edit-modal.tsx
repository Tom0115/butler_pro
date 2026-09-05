import { useEffect, useState } from 'react';
import { App, Form, Input, Modal, Select } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { systemApi } from '../../api/system';

export interface UserEditTarget {
  /** 0 = 新增 */
  id: number;
  username: string;
  name: string;
  roleId: number;
  remark?: string;
}

/** 新增/编辑用户弹窗（编辑不改用户名、无密码项） */
export function UserEditModal({
  editing,
  onClose,
}: {
  editing: UserEditTarget | null;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);

  const roleQuery = useQuery({
    queryKey: ['system', 'roleOptions'],
    queryFn: () => systemApi.roleOptions(),
  });
  const roleOptions = (roleQuery.data?.list ?? []).map((r) => ({ value: r.id, label: r.name }));

  // 打开时 resetFields 清残留再灌值（防回显串值，见 3b308db 提交教训）
  useEffect(() => {
    if (!editing) return;
    form.resetFields();
    form.setFieldsValue({ name: editing.name, roleId: editing.roleId, remark: editing.remark });
  }, [editing, form]);

  async function submit(values: {
    username?: string;
    name: string;
    password?: string;
    roleId: number;
    remark?: string;
  }) {
    if (!editing) return;
    setSubmitting(true);
    try {
      if (editing.id) {
        await systemApi.userUpdate({
          id: editing.id,
          name: values.name,
          roleId: values.roleId,
          remark: values.remark,
        });
        message.success('保存成功');
      } else {
        await systemApi.userCreate({
          username: values.username!,
          name: values.name,
          password: values.password ?? '',
          roleId: values.roleId,
          remark: values.remark,
        });
        message.success('新增用户成功');
      }
      onClose();
      queryClient.invalidateQueries({ queryKey: ['system', 'users'] });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      title={editing?.id ? `编辑用户：${editing.username}` : '新增用户'}
      open={!!editing}
      onCancel={onClose}
      confirmLoading={submitting}
      forceRender
      onOk={() => form.submit()}
    >
      <Form form={form} layout="vertical" onFinish={(values) => submit(values).catch(() => undefined)}>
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
  );
}
