<script setup lang="ts">
import { useAuthStore } from '@/store/auth';
import { useTabbarStore } from '@/store/tabbar';
import { MENU } from '@/config/menu';
import AppSidebarNav from './sidebar/AppSidebarNav.vue';
import AppTabBar from './tabbar/AppTabBar.vue';
import AppHeader from '@/components/layout/header/AppHeader.vue';
defineOptions({ name: 'AppLayout' });

const route = useRoute();
const router = useRouter();
const store = useAuthStore();
const tabbar = useTabbarStore();

const permissions = computed(() => store.user?.permissions ?? []);

// 页面名单一事实源 = 路由 meta.title（2026-10-09 定稿）：菜单 action/plus 的 label 缺省
// 按 path 派生（菜单与页签/浏览器标签同源永不漂移）；显式 label 仅限入口文案确实要不同
// 于页面名的场景（dev 下与路由 title 不一致会告警）；派生不到（path 拼错/路由改名）
// fallback 显示 path 原文，错一眼可见而非静默空白
const titleByPath = new Map(router.getRoutes().map((r) => [r.path, r.meta.title ?? '']));

function labelOf(def: { label?: string; path: string }): string {
  if (def.label) {
    if (import.meta.env.DEV && def.label !== titleByPath.get(def.path)) {
      console.warn(
        `[menu] 显式 label「${def.label}」与路由 meta.title「${titleByPath.get(def.path) || '(无)'}」不一致（${def.path}）`,
      );
    }
    return def.label;
  }
  return titleByPath.get(def.path) || def.path;
}

const menus = computed(() =>
  MENU.filter((m) => permissions.value.includes(m.permission)).map((m) => ({
    ...m,
    modules: m.modules.map((mod) => ({
      ...mod,
      actions: mod.actions.map((a) => ({
        ...a,
        label: labelOf(a),
        ...(a.plus ? { plus: { ...a.plus, label: labelOf(a.plus) } } : {}),
      })),
    })),
  })),
);

// 浏览器标签页跟随当前页面（此前恒显 index.html 的 "butler-pro"，多系统标签不可分辨）；
// 无 title 的路由（登录页等）回基名
watch(
  () => route.meta.title,
  (t) => {
    document.title = t ? `${t} · butler-pro` : 'butler-pro';
  },
  { immediate: true },
);
</script>

<template>
  <!-- shadcn 框架模式（2026-10-04）：侧栏通到顶（品牌入驻侧栏头，SidebarHeader 模式），顶栏只跨内容区；
       工作区 12px 环衬。单岛结构（2026-10-05 用户走查：页签条与内容两张浮岛间的灰河有分离感）：
       行业惯例（浏览器/VS Code/shadcn-admin）页签直接贴内容容器——岛本体承载全部 chrome，页签条 =
       岛头（自带 border-b 弱线），main 填充岛身，页签与内容零间距一体。
       阴影层级规则（2026-10-05 用户走查"阴影太重"定稿）：岛 = 全站唯一浮层，只留 shadow-xs 发丝影
       （配边框分层足够）；岛内一切嵌套面（页面卡/表格卡/瓦片）只用边框不带阴影——多层 shadow 堆叠
       是"太重"的根源（shadcn 卡片带 shadow-sm 的前提是直接浮在页面底色上，嵌套场景不照搬）。
       岛不加 overflow-hidden：FormShell 的滚动条轨道要悬挂出岛入右侧灰缝（railInset
       负值）；顶部圆角由页签条自持 rounded-t-inner-xl，底角由各页白根自持（8c1c187 配方），
       最外层布局根仍有 overflow-hidden 兜底 -->
  <div class="flex h-screen overflow-hidden">
    <app-sidebar-nav
      :menus="menus"
      :permissions="permissions"
    />
    <div class="flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas">
      <app-header />
      <div class="flex min-h-0 flex-1 flex-col p-3">
        <div class="flex min-h-0 flex-1 flex-col rounded-xl border border-line bg-surface shadow-xs">
          <app-tab-bar />
          <main class="flex min-h-0 flex-1">
            <router-view v-slot="{ Component }">
              <!-- 渲染键 = tabKey ?? fullPath（2026-10-09 编辑类单实例）：归一签共享一个
                   KeepAlive 实例（组件响应参数变化重装载），普通签（详情页）保持每 fullPath
                   一实例（真多开，参数重访恢复现场） -->
              <keep-alive :include="tabbar.cachedNames">
                <component
                  :is="Component"
                  :key="route.meta.tabKey ?? route.fullPath"
                />
              </keep-alive>
            </router-view>
          </main>
        </div>
      </div>
    </div>
  </div>
</template>
