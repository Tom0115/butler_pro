import type { IconName } from '@/components/ui/ui-icon/icons';

/** 侧边栏导航项（config/menu.ts 定义，见需求文档第 4 节页面清单） */
export interface MenuAction {
  /** 操作名（小卡片文字）。缺省 = 按 path 派生路由 meta.title（页面名单一事实源，
   *  2026-10-09 定稿——菜单与页签/浏览器标签永不漂移）；显式写入仅限入口文案确实
   *  要不同于页面名的场景（dev 下与路由 title 不一致会告警） */
  label?: string;
  path: string;
  /** 进入该页所需权限码（缺省跟随所属菜单的顶层权限） */
  permission?: string;
  /** 小卡片右侧的"新增"快捷操作（如 新增商品）；label 同样缺省派生（create 路由 title） */
  plus?: { label?: string; path: string; permission?: string };
}

/** 悬浮卡片内的模块标题分组（如 商品 / 客户） */
export interface MenuModule {
  /** 列标题文字；省略时不显示文字，但列头仍占位保持各列 item 对齐 */
  title?: string;
  actions: MenuAction[];
  /** 列标题旁的可选徽标文案（如 流程引导，仅展示） */
  badge?: string;
}

/** 侧边栏项 key = 路由前缀；默认跳转取第一个可见 action */
export interface MenuDef {
  key: string;
  label: string;
  /** 图标语义名（AppIcon 注册表） */
  icon: IconName;
  permission: string;
  modules: MenuModule[];
  /** 直达菜单：不弹悬浮卡片，点击直接打开第一个可见 action（如首页） */
  direct?: true;
}
