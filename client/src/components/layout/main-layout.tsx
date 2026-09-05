import { useMemo, useRef, useState } from 'react';
import { Layout } from 'antd';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { useAuthStore } from '../../store/auth';
import { MENU } from '../../config/menu';
import { SideNav } from './side-nav';
import { NavHoverCard } from './nav-hover-card';
import { UserDropdown } from './user-dropdown';

/** 悬浮卡片在鼠标离开 item/卡片后延迟关闭的毫秒数（给"跨过缝隙"留时间） */
const CLOSE_DELAY_MS = 120;

/** 主布局：侧边栏 + 悬浮导航卡片 + 顶栏用户区 + 内容出口 */
export default function MainLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((s) => s.user);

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

  const openMenu = menus.find((m) => m.key === openKey) ?? null;

  return (
    <Layout style={{ minHeight: '100vh', flexDirection: 'row' }}>
      <SideNav
        menus={menus}
        pathname={location.pathname}
        onItemEnter={openCard}
        onItemLeave={scheduleClose}
        onItemClick={(key) => {
          const path = defaultPath(key);
          if (path) go(path);
        }}
      />

      {openMenu && (
        <NavHoverCard
          menu={openMenu}
          top={cardTop}
          permissions={permissions}
          onGo={go}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
        />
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
          <UserDropdown />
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
