import type { MenuOption } from 'naive-ui';
import type { IconName } from '../components/ui/app-icon/icons';
import type { NavChild, NavEntry, NavLeaf } from './nav-registry';
import { ROUTE_DEFS } from './route-defs';

export type NavIconRenderer = (name: IconName) => NonNullable<MenuOption['icon']>;

function leafOption(leaf: NavLeaf, renderIcon?: NavIconRenderer): MenuOption {
  if (leaf.phase === 'reserved') {
    const option: MenuOption = { key: leaf.key, label: leaf.label, disabled: true };
    if (leaf.icon && renderIcon) option.icon = renderIcon(leaf.icon);
    return option;
  }
  const option: MenuOption = { key: leaf.route, label: ROUTE_DEFS[leaf.route].title };
  if (renderIcon) option.icon = renderIcon(leaf.icon);
  return option;
}

function childOption(child: NavChild): MenuOption {
  if (child.phase === 'reserved') {
    return { key: child.key, label: child.label, disabled: true };
  }
  return { key: child.route, label: ROUTE_DEFS[child.route].title };
}

export function toMenuOptions(entries: readonly NavEntry[], renderIcon?: NavIconRenderer): MenuOption[] {
  return entries.map((entry) => {
    if ('children' in entry) {
      const option: MenuOption = {
        key: entry.key,
        label: entry.label,
        children: entry.children.map(childOption),
      };
      if (renderIcon) option.icon = renderIcon(entry.icon);
      return option;
    }
    return leafOption(entry, renderIcon);
  });
}
