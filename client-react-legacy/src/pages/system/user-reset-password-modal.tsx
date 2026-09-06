import { useEffect } from 'react';
import { App, Form, Input, Modal, Typography } from 'antd';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { UserDto } from '@butler/api-contracts';
import { systemApi } from '../../api/system';

/** 重置密码弹窗：重置后用户下次登录须修改密码 */
export function UserResetPasswordModal({
  target,
  onClose,
}: {
  target: UserDto | null;
  onClose: () => void;
}) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [resetForm] = Form.useForm();

  // 重置密码弹窗：不清理会残留上一次输入的密码
  useEffect(() => {
    if (!target) return;
    resetForm.resetFields();
  }, [target, resetForm]);

  const resetMut = useMutation({
    mutationFn: (args: { id: number; newPassword: string }) => systemApi.userResetPassword(args),
    onSuccess: () => {
      message.success('密码已重置，用户下次登录须修改');
      onClose();
      queryClient.invalidateQueries({ queryKey: ['system', 'users'] });
    },
  });

  return (
    <Modal
      title={`重置密码：${target?.username ?? ''}`}
      open={!!target}
      onCancel={onClose}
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
          if (target) resetMut.mutate({ id: target.id, newPassword: values.newPassword });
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
  );
}
