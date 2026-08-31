import { useMemo, useState } from 'react';
import { Dropdown, Layout, Menu } from 'antd';
import type { MenuProps } from 'antd';
import {
  BarChartOutlined,
  DatabaseOutlined,
  DollarOutlined,
  DownOutlined,
  HomeOutlined,
  KeyOutlined,
  LogoutOutlined,
  ShopOutlined,
  ShoppingCartOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { useAuthStore } from '../store/auth';

interface MenuItemDef {
  key: string;
  label: string;
  icon: React.ReactNode;
  permission: string;
}

/** 顶层菜单（页面随里程碑挂入，permission 见 5.7 权限矩阵） */
const MENU_DEFS: MenuItemDef[] = [
  { key: '/', label: '首页', icon: <HomeOutlined />, permission: 'dashboard' },
  { key: '/product', label: '基础资料', icon: <DatabaseOutlined />, permission: 'product.view' },
  { key: '/purchase', label: '采购', icon: <ShoppingCartOutlined />, permission: 'purchase.view' },
  { key: '/sale', label: '销售', icon: <ShopOutlined />, permission: 'sale.pos' },
  { key: '/inventory', label: '库存', icon: <DatabaseOutlined />, permission: 'inventory.view' },
  { key: '/fund', label: '资金', icon: <DollarOutlined />, permission: 'fund.view' },
  { key: '/report', label: '报表', icon: <BarChartOutlined />, permission: 'report.view' },
  { key: '/system', label: '系统', icon: <TeamOutlined />, permission: 'system.user' },
];

export default function MainLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const clear = useAuthStore((s) => s.clear);
  const [collapsed, setCollapsed] = useState(false);

  const visibleMenus = useMemo(
    () => MENU_DEFS.filter((m) => user?.permissions.includes(m.permission)),
    [user],
  );

  const menuItems: MenuProps['items'] = visibleMenus.map((m) => ({
    key: m.key,
    icon: m.icon,
    label: m.label,
  }));

  const userMenu: MenuProps['items'] = [
    { key: 'change-password', icon: <KeyOutlined />, label: '修改密码' },
    { type: 'divider' },
    { key: 'logout', icon: <LogoutOutlined />, label: '退出登录' },
  ];

  function onUserMenuClick({ key }: { key: string }) {
    if (key === 'logout') {
      clear();
      navigate('/login', { replace: true });
      return;
    }
    if (key === 'change-password') {
      navigate('/change-password');
    }
  }

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Sider collapsible collapsed={collapsed} onCollapse={setCollapsed}>
        <div
          style={{
            color: '#fff',
            textAlign: 'center',
            padding: '16px 0',
            fontWeight: 600,
            fontSize: collapsed ? 14 : 16,
          }}
        >
          {collapsed ? 'BP' : 'butler-pro'}
        </div>
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={[location.pathname]}
          items={menuItems}
          onClick={({ key }) => navigate(key)}
        />
      </Layout.Sider>
      <Layout>
        <Layout.Header
          style={{
            background: '#fff',
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            paddingInline: 24,
          }}
        >
          <Dropdown menu={{ items: userMenu, onClick: onUserMenuClick }}>
            <span style={{ cursor: 'pointer' }}>
              <UserOutlined /> {user?.name ?? '未登录'} <DownOutlined />
            </span>
          </Dropdown>
        </Layout.Header>
        <Layout.Content style={{ margin: 16 }}>
          <Outlet />
        </Layout.Content>
        <Layout.Footer style={{ textAlign: 'center', fontSize: 12, color: '#999' }}>
          butler-pro 进销存 · v0.1.0
        </Layout.Footer>
      </Layout>
    </Layout>
  );
}
