import { useState } from 'react';
import { Button, Card, Form, Input, Typography, App } from 'antd';
import { useNavigate } from 'react-router';
import { ChangePasswordSchema, type ChangePasswordDto } from '@butler/api-contracts';
import { authApi } from '../api/auth';
import { useAuthStore } from '../store/auth';

export default function ChangePasswordPage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const setAuth = useAuthStore((s) => s.setAuth);
  const [loading, setLoading] = useState(false);

  async function onFinish(values: ChangePasswordDto) {
    const parsed = ChangePasswordSchema.safeParse(values);
    if (!parsed.success) {
      message.error(parsed.error.issues[0]?.message ?? '请检查输入');
      return;
    }
    setLoading(true);
    try {
      const result = await authApi.changePassword(parsed.data);
      // 改密后旧 token 已失效（tokenVersion 递增），用返回的新 token 续期登录态
      setAuth(result.token, result.user);
      message.success('密码修改成功');
      navigate('/', { replace: true });
    } catch {
      // 错误已由拦截器统一提示（原密码错误等）
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ maxWidth: 420, margin: '80px auto', padding: '0 16px' }}>
      <Card>
        <Typography.Title level={4}>修改密码</Typography.Title>
        {user?.mustChangePassword && (
          <Typography.Paragraph type="warning">
            首次登录（或密码已被重置），请先设置新密码。
          </Typography.Paragraph>
        )}
        <Form<ChangePasswordDto> layout="vertical" onFinish={onFinish}>
          <Form.Item
            name="oldPassword"
            label="原密码"
            rules={[{ required: true, message: '请输入原密码' }]}
          >
            <Input.Password autoFocus />
          </Form.Item>
          <Form.Item
            name="newPassword"
            label="新密码"
            rules={[
              { required: true, message: '请输入新密码' },
              { min: 6, message: '新密码至少 6 位' },
            ]}
          >
            <Input.Password />
          </Form.Item>
          <Form.Item
            name="confirm"
            label="确认新密码"
            dependencies={['newPassword']}
            rules={[
              { required: true, message: '请再次输入新密码' },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  return !value || getFieldValue('newPassword') === value
                    ? Promise.resolve()
                    : Promise.reject(new Error('两次输入的密码不一致'));
                },
              }),
            ]}
          >
            <Input.Password />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading}>
            保存新密码
          </Button>
        </Form>
      </Card>
    </div>
  );
}
