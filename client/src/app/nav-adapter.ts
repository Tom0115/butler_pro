import type { MenuOption } from 'naive-ui';
import type { IconName } from '../components/ui/app-icon/icons';
import type { NavChild, NavEntry, NavLeaf } from './nav-registry';
import { ROUTE_DEFS } from './route-defs';

export type NavIconRenderer = (name: IconName) => NonNullable<MenuOption['icon']>;

type NavNode = NavLeaf | NavChild;

function nodeOption(node: NavNode, renderIcon?: NavIconRenderer): MenuOption {
  if (node.phase === 'reserved') {
    const option: MenuOption = { key: node.key, label: node.label, disabled: true };
    if ('icon' in node && node.icon && renderIcon) option.icon = renderIcon(node.icon);
    return option;
  }
  const option: MenuOption = { key: node.route, label: ROUTE_DEFS[node.route].title };
  if ('icon' in node && renderIcon) option.icon = renderIcon(node.icon);
  return option;
}

export function toMenuOptions(entries: readonly NavEntry[], renderIcon?: NavIconRenderer): MenuOption[] {
  return entries.map((entry) => {
    if ('children' in entry) {
      const option: MenuOption = {
        key: entry.key,
        label: entry.label,
        children: entry.children.map((child) => nodeOption(child, renderIcon)),
      };
      if (renderIcon) option.icon = renderIcon(entry.icon);
      return option;
    }
    return nodeOption(entry, renderIcon);
  });
}
