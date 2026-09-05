import type { MenuDef } from '../../config/menu-types';

interface SideNavProps {
  menus: MenuDef[];
  /** 当前路由路径（判断高亮） */
  pathname: string;
  onItemEnter: (key: string, el: HTMLElement) => void;
  onItemLeave: () => void;
  onItemClick: (key: string) => void;
}

/** 侧边栏：宽 100、白底、图标在上文字在下；hover 触发悬浮导航卡片 */
export function SideNav({ menus, pathname, onItemEnter, onItemLeave, onItemClick }: SideNavProps) {
  function isItemActive(key: string): boolean {
    if (key === '/') return pathname === '/';
    return pathname.startsWith(key);
  }

  return (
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
            onMouseEnter={(e) => onItemEnter(m.key, e.currentTarget)}
            onMouseLeave={onItemLeave}
            onClick={() => onItemClick(m.key)}
          >
            <span className="side-icon">{m.icon}</span>
            <span className="side-label">{m.label}</span>
          </div>
        ))}
      </nav>
    </aside>
  );
}
