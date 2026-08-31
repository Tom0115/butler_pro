import { useState } from 'react';
import { Button, Card, Form, Input, Typography } from 'antd';
import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router';
import { LoginSchema, type LoginDto } from '@butler/api-contracts';
import { authApi } from '../api/auth';
import { useAuthStore } from '../store/auth';
import { RequestError } from '../api/client';

export default function LoginPage() {
  const navigate = useNavigate();
  const setAuth = useAuthStore((s) => s.setAuth);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onFinish(values: LoginDto) {
    const parsed = LoginSchema.safeParse(values);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? '请输入用户名和密码');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const { token, user } = await authApi.login(parsed.data);
      setAuth(token, user);
      navigate(user.mustChangePassword ? '/change-password' : '/', {
        replace: true,
      });
    } catch (e) {
      setError(
        e instanceof RequestError ? e.message : '登录失败，请稍后重试',
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#f0f2f5',
      }}
    >
      <Card style={{ width: 360 }}>
        <Typography.Title level={3} style={{ textAlign: 'center' }}>
          butler-pro 进销存
        </Typography.Title>
        <Form<LoginDto> onFinish={onFinish} size="large">
          <Form.Item name="username">
            <Input prefix={<UserOutlined />} placeholder="用户名" autoFocus />
          </Form.Item>
          <Form.Item name="password">
            <Input.Password prefix={<LockOutlined />} placeholder="密码" />
          </Form.Item>
          {error && (
            <Typography.Text type="danger" style={{ display: 'block', marginBottom: 12 }}>
              {error}
            </Typography.Text>
          )}
          <Button type="primary" htmlType="submit" block loading={loading}>
            登录
          </Button>
        </Form>
      </Card>
    </div>
  );
}
