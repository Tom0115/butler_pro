import { Dropdown } from 'antd';
import type { MenuProps } from 'antd';
import { DownOutlined, KeyOutlined, LogoutOutlined, UserOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router';
import { useAuthStore } from '../../store/auth';

/** 顶栏用户下拉：修改密码 / 退出登录（清登录态跳登录页） */
export function UserDropdown() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const clear = useAuthStore((s) => s.clear);

  const items: MenuProps['items'] = [
    { key: 'change-password', icon: <KeyOutlined />, label: '修改密码' },
    { type: 'divider' },
    { key: 'logout', icon: <LogoutOutlined />, label: '退出登录' },
  ];

  function onClick({ key }: { key: string }) {
    if (key === 'logout') {
      clear();
      navigate('/login', { replace: true });
      return;
    }
    if (key === 'change-password') navigate('/change-password');
  }

  return (
    <Dropdown menu={{ items, onClick }}>
      <span style={{ cursor: 'pointer' }}>
        <UserOutlined /> {user?.name ?? '未登录'} <DownOutlined />
      </span>
    </Dropdown>
  );
}
