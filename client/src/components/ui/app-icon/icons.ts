import {
  Archive,
  Award,
  CornerUpLeft,
  FileText,
  Home,
  List,
  Package,
  Repeat,
  Ruler,
  Settings,
  ShoppingCart,
  Sparkles,
  Tag,
  Truck,
  User,
  Users,
} from '@lucide/vue';

export const iconRegistry = {
  sparkles: Sparkles,
  home: Home,
  package: Package,
  repeat: Repeat,
  'file-text': FileText,
  'corner-up-left': CornerUpLeft,
  tag: Tag,
  award: Award,
  ruler: Ruler,
  users: Users,
  user: User,
  list: List,
  'shopping-cart': ShoppingCart,
  archive: Archive,
  truck: Truck,
  settings: Settings,
} as const;

export type IconName = keyof typeof iconRegistry;
