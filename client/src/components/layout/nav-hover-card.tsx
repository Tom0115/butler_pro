import { PlusCircleOutlined } from '@ant-design/icons';
import type { MenuDef } from '../../config/menu-types';

interface NavHoverCardProps {
  /** 当前展开的菜单定义 */
  menu: MenuDef;
  /** 卡片垂直位置（随触发的侧边栏 item 对齐） */
  top: number;
  /** 当前用户权限码集合（过滤不可见 action） */
  permissions: string[];
  onGo: (path: string) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

/** 悬浮导航卡片：鼠标在侧边栏 item 或卡片本体上时保持显示（关闭逻辑由父级调度） */
export function NavHoverCard({
  menu,
  top,
  permissions,
  onGo,
  onMouseEnter,
  onMouseLeave,
}: NavHoverCardProps) {
  return (
    <div
      className="hover-card"
      style={{ top }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      <div className="hc-header">{menu.label}</div>
      {menu.modules.map((mod) => {
        const visible = mod.actions.filter(
          (a) => !a.permission || permissions.includes(a.permission),
        );
        if (!visible.length) return null;
        return (
          <div key={mod.title} className="hc-module">
            <div className="hc-module-title">{mod.title}</div>
            {visible.map((action) => (
              <div key={action.path} className="hc-row" onClick={() => onGo(action.path)}>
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
                        onGo(action.plus!.path);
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
  );
}
