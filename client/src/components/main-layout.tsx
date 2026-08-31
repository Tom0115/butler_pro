import { useMemo, useRef, useState } from 'react';
import { Dropdown, Layout } from 'antd';
import type { MenuProps } from 'antd';
import {
  DownOutlined,
  KeyOutlined,
  LogoutOutlined,
  PlusCircleOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { useAuthStore } from '../store/auth';
import { MENU } from '../config/menu';

/** 悬浮卡片在鼠标离开 item/卡片后延迟关闭的毫秒数（给"跨过缝隙"留时间） */
const CLOSE_DELAY_MS = 120;

export default function MainLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const clear = useAuthStore((s) => s.clear);

  const permissions = useMemo(() => user?.permissions ?? [], [user]);
  const menus = useMemo(
    () => MENU.filter((m) => permissions.includes(m.permission)),
    [permissions],
  );

  /** 当前展开悬浮卡片的菜单 key + 卡片垂直位置（随触发 item 对齐） */
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [cardTop, setCardTop] = useState(0);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const cancelClose = () => clearTimeout(closeTimer.current);
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = setTimeout(() => setOpenKey(null), CLOSE_DELAY_MS);
  };

  function openCard(key: string, el: HTMLElement) {
    cancelClose();
    setOpenKey(key);
    const rect = el.getBoundingClientRect();
    const maxTop = window.innerHeight - 420 > 12 ? window.innerHeight - 420 : 12;
    setCardTop(Math.min(Math.max(rect.top - 16, 12), maxTop));
  }

  function go(path: string) {
    setOpenKey(null);
    navigate(path);
  }

  function defaultPath(key: string): string | null {
    const def = menus.find((m) => m.key === key);
    if (!def) return null;
    for (const mod of def.modules) {
      for (const action of mod.actions) {
        if (!action.permission || permissions.includes(action.permission)) {
          return action.path;
        }
      }
    }
    return null;
  }

  function isItemActive(key: string): boolean {
    if (key === '/') return location.pathname === '/';
    return location.pathname.startsWith(key);
  }

  const openMenu = menus.find((m) => m.key === openKey) ?? null;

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
    if (key === 'change-password') navigate('/change-password');
  }

  return (
    <Layout style={{ minHeight: '100vh', flexDirection: 'row' }}>
      {/* 侧边栏：宽 100、白底、图标在上文字在下 */}
      <aside className="side">
        <div className="side-logo" title="butler-pro">
          BP
        </div>
        <nav className="side-nav">
          {menus.map((m) => (
            <div
              key={m.key}
              role="menuitem"
              title={m.label}
              className={`side-item${isItemActive(m.key) ? ' active' : ''}`}
              onMouseEnter={(e) => openCard(m.key, e.currentTarget)}
              onMouseLeave={scheduleClose}
              onClick={() => {
                const path = defaultPath(m.key);
                if (path) go(path);
              }}
            >
              <span className="side-icon">{m.icon}</span>
              <span className="side-label">{m.label}</span>
            </div>
          ))}
        </nav>
      </aside>

      {/* 悬浮导航卡片：鼠标在 item 或卡片本体上时保持显示 */}
      {openMenu && (
        <div
          className="hover-card"
          style={{ top: cardTop }}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
        >
          <div className="hc-header">{openMenu.label}</div>
          {openMenu.modules.map((mod) => {
            const visible = mod.actions.filter(
              (a) => !a.permission || permissions.includes(a.permission),
            );
            if (!visible.length) return null;
            return (
              <div key={mod.title} className="hc-module">
                <div className="hc-module-title">{mod.title}</div>
                {visible.map((action) => (
                  <div
                    key={action.path}
                    className="hc-row"
                    onClick={() => go(action.path)}
                  >
                    <span className="hc-row-label">{action.label}</span>
                    {action.plus &&
                      (!action.plus.permission ||
                        permissions.includes(action.plus.permission)) && (
                        <span
                          role="button"
                          title={action.plus.label}
                          aria-label={action.plus.label}
                          className="hc-plus"
                          onClick={(e) => {
                            e.stopPropagation();
                            go(action.plus!.path);
                          }}
                        >
                          <PlusCircleOutlined />
                        </span>
                      )}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      )}

      <Layout>
        <Layout.Header
          style={{
            background: '#fff',
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'center',
            paddingInline: 24,
            borderBottom: '1px solid #f0f0f0',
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
