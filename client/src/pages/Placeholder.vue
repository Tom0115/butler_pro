<template>
  <div
    ref="rootEl"
    class="relative flex h-full overflow-hidden"
    @mouseleave="resetToDefault"
  >
    <aside
      ref="sidebarEl"
      class="flex w-sidebar shrink-0 flex-col border-r border-divider bg-surface"
    >
      <div class="flex h-header shrink-0 items-center gap-2 px-4">
        <div class="flex size-7 shrink-0 items-center justify-center rounded-control bg-primary-tint text-primary-text">
          <app-icon
            name="sparkles"
            class="text-16"
          />
        </div>
        <span class="truncate text-14 font-semibold text-strong">管家进销存</span>
      </div>
      <nav class="flex min-h-0 flex-1 flex-col gap-1 px-2 py-2">
        <button
          v-for="entry in ENTRIES"
          :key="entry.key"
          type="button"
          :data-key="entry.key"
          class="group flex h-9 w-full shrink-0 cursor-pointer select-none items-center gap-3 rounded-container px-3 text-14 transition-colors"
          :class="entry.key === activeKey ? 'bg-surface-selected text-primary-text' : 'text-body hover:bg-surface-hover hover:text-strong'"
          @mouseenter="onRowEnter(entry)"
        >
          <app-icon
            :name="entry.icon"
            class="text-18"
            :class="entry.key === activeKey ? 'text-primary-text' : 'text-icon-secondary group-hover:text-icon-strong'"
          />
          <span class="truncate">{{ entry.label }}</span>
          <span
            v-if="entry.badge"
            class="ml-auto inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-error px-1 text-11 font-medium text-inverse"
          >{{ entry.badge }}</span>
          <app-icon
            v-else-if="entry.pages.length > 1"
            name="chevrons-right"
            class="ml-auto text-12 text-icon-placeholder group-hover:text-icon-secondary"
          />
        </button>
      </nav>
      <div class="flex h-12 shrink-0 items-center border-t border-divider px-3">
        <app-icon-button
          name="chevrons-left"
          label="收起侧栏"
        />
      </div>
    </aside>
    <main class="min-w-0 flex-1 bg-canvas">
      <div class="flex h-full items-center justify-center px-8">
        <div class="max-w-96 rounded-container border border-divider bg-surface p-6 shadow-card">
          <p class="text-16 font-semibold text-strong">
            侧边栏浮层面板 · 样式演示
          </p>
          <p class="mt-2 text-13 text-secondary">
            悬停左侧任意项，右侧浮出对应面板；鼠标移出后回到「档案」钉住态。
          </p>
          <ul class="mt-4 flex list-disc flex-col gap-2 pl-5 text-13 text-secondary">
            <li>分组项：面板头（组图标 + 组说明 + 页数）+ 页面入口列表。</li>
            <li>单项页：仅一张入口卡，无面板头。</li>
            <li>「规划中」条目为占位形态，不可点击。</li>
          </ul>
        </div>
      </div>
    </main>
    <div
      ref="panelEl"
      class="fly-panel absolute left-sidebar z-(--bp-z-dropdown) w-76 select-none overflow-hidden rounded-overlay border border-divider bg-surface-elevated shadow-overlay"
      :style="{ top: `${panelTop}px` }"
    >
      <div
        :key="activeKey"
        class="panel-in flex flex-col"
      >
        <template v-if="active">
          <template v-if="active.desc">
            <div class="flex items-center gap-3 px-4 pb-3 pt-3">
              <div class="flex size-8 shrink-0 items-center justify-center rounded-control bg-primary-tint text-primary-text">
                <app-icon
                  :name="active.icon"
                  class="text-16"
                />
              </div>
              <div class="flex min-w-0 flex-1 flex-col">
                <span class="truncate text-14 font-semibold text-strong">{{ active.label }}</span>
                <span class="truncate text-12 text-secondary">{{ active.desc }}</span>
              </div>
              <span class="shrink-0 text-12 text-aux">{{ active.pages.length }} 个页面</span>
            </div>
            <div class="border-b border-divider" />
          </template>
          <div class="flex flex-col gap-0.5 p-2">
            <button
              v-for="page in active.pages"
              :key="page.key"
              type="button"
              class="group flex w-full items-center gap-3 rounded-container px-2 py-2 text-left transition-colors"
              :class="page.reserved ? 'cursor-default' : 'cursor-pointer hover:bg-surface-hover'"
            >
              <div
                class="flex size-9 shrink-0 items-center justify-center rounded-control bg-surface-sunken transition-colors"
                :class="page.reserved ? 'text-icon-placeholder' : 'text-icon-secondary group-hover:bg-primary-tint group-hover:text-primary-text'"
              >
                <app-icon
                  :name="page.icon"
                  class="text-16"
                />
              </div>
              <div class="min-w-0 flex-1">
                <p
                  class="truncate text-14 font-medium"
                  :class="page.reserved ? 'text-secondary' : 'text-strong'"
                >
                  {{ page.label }}
                </p>
                <p
                  v-if="page.desc"
                  class="truncate text-12 text-secondary"
                >
                  {{ page.desc }}
                </p>
              </div>
              <n-tag
                v-if="page.reserved"
                size="small"
                :bordered="false"
              >
                规划中
              </n-tag>
              <span
                v-else-if="page.badge"
                class="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-error px-1 text-11 font-medium text-inverse"
              >{{ page.badge }}</span>
              <app-icon
                v-else
                name="chevrons-right"
                class="shrink-0 text-12 text-icon-placeholder opacity-0 transition-opacity group-hover:opacity-100"
              />
            </button>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import AppIcon from '@/components/ui/app-icon/AppIcon.vue';
import AppIconButton from '@/components/ui/app-icon-button/AppIconButton.vue';
import type { IconName } from '@/components/ui/app-icon/icons';

interface PanelPage {
  key: string;
  label: string;
  icon: IconName;
  desc?: string;
  badge?: number;
  reserved?: boolean;
}

interface PanelEntry {
  key: string;
  label: string;
  icon: IconName;
  desc?: string;
  badge?: number;
  pages: PanelPage[];
}

const ENTRIES: PanelEntry[] = [
  {
    key: 'dashboard',
    label: '仪表盘',
    icon: 'home',
    pages: [
      { key: 'dashboard-page', label: '仪表盘', icon: 'home', desc: '经营总览与库存预警速览' },
    ],
  },
  {
    key: 'stock',
    label: '实时库存',
    icon: 'package',
    badge: 3,
    pages: [
      { key: 'stock-page', label: '实时库存', icon: 'package', desc: '按商品/品牌/分类查库存与预警', badge: 3 },
    ],
  },
  {
    key: 'sale',
    label: '销售',
    icon: 'shopping-cart',
    desc: '开单、跟单与售后处理',
    pages: [
      { key: 'sale-new', label: '销售开单', icon: 'file-text', desc: '键盘流快速录单' },
      { key: 'sale-list', label: '销售单列表', icon: 'list', desc: '查询、作废与导出' },
      { key: 'sale-return', label: '销售退货', icon: 'corner-up-left', desc: '对已售商品做入库冲正' },
    ],
  },
  {
    key: 'archive',
    label: '档案',
    icon: 'archive',
    desc: '商品与客户基础数据',
    pages: [
      { key: 'product', label: '商品管理', icon: 'tag', desc: '商品建档、分类与价格' },
      { key: 'product-brand', label: '品牌管理', icon: 'award', desc: '品牌字典维护' },
      { key: 'product-unit', label: '单位管理', icon: 'ruler', desc: '计量单位字典' },
      { key: 'customer', label: '客户管理', icon: 'users', desc: '客户档案与联系方式' },
    ],
  },
  {
    key: 'flow',
    label: '出入库流水',
    icon: 'repeat',
    pages: [
      { key: 'flow-page', label: '出入库流水', icon: 'repeat', desc: '全部出入库记录只读流水' },
    ],
  },
  {
    key: 'purchase',
    label: '采购',
    icon: 'truck',
    desc: '供应商与采购协同',
    pages: [
      { key: 'purchase-supplier', label: '供应商管理', icon: 'truck', reserved: true },
      { key: 'purchase-order', label: '采购单', icon: 'file-text', reserved: true },
      { key: 'purchase-return', label: '采购退货', icon: 'corner-up-left', reserved: true },
    ],
  },
  {
    key: 'system',
    label: '系统',
    icon: 'settings',
    desc: '账号与审计',
    pages: [
      { key: 'system-user', label: '用户管理', icon: 'user', desc: '登录账号与启停' },
      { key: 'system-audit', label: '操作日志', icon: 'list', desc: '全操作留痕查询' },
    ],
  },
];

const DEFAULT_KEY = 'archive';

const rootEl = ref<HTMLElement | null>(null);
const sidebarEl = ref<HTMLElement | null>(null);
const panelEl = ref<HTMLElement | null>(null);
const activeKey = ref(DEFAULT_KEY);
const panelTop = ref(96);

const active = computed(() => ENTRIES.find((entry) => entry.key === activeKey.value));

function syncPanel() {
  const root = rootEl.value;
  const row = sidebarEl.value?.querySelector<HTMLElement>(`[data-key="${activeKey.value}"]`);
  const panel = panelEl.value;
  if (!root || !row || !panel) return;
  const rootRect = root.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const centered = rowRect.top - rootRect.top + rowRect.height / 2 - panel.offsetHeight / 2;
  panelTop.value = Math.max(
    Math.min(centered, rootRect.height - panel.offsetHeight - 12),
    12,
  );
}

function onRowEnter(entry: PanelEntry) {
  if (entry.key === activeKey.value) return;
  activeKey.value = entry.key;
  void nextTick(syncPanel);
}

function resetToDefault() {
  if (activeKey.value === DEFAULT_KEY) return;
  activeKey.value = DEFAULT_KEY;
  void nextTick(syncPanel);
}

onMounted(() => {
  void nextTick(syncPanel);
});
</script>

<style scoped>
.fly-panel {
  transition: top var(--bp-fast) var(--bp-ease-standard);
}

.panel-in {
  animation: panel-in var(--bp-fast) var(--bp-ease-standard);
}

@keyframes panel-in {
  from {
    opacity: 0;
    transform: translateX(-6px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .fly-panel {
    transition: none;
  }

  .panel-in {
    animation: none;
  }
}
</style>
