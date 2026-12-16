<template>
  <div
    ref="rootEl"
    class="relative flex h-full overflow-hidden"
    @mouseenter="cancelReset"
    @mouseleave="resetToDefault"
  >
    <aside
      ref="sidebarEl"
      class="flex w-28 shrink-0 flex-col border-r border-divider bg-surface"
      @mouseleave="scheduleReset"
    >
      <div class="flex h-14 shrink-0 items-center justify-center">
        <div
          class="flex size-9 items-center justify-center rounded-container bg-primary text-icon-inverse"
        >
          <app-icon
            name="sparkles"
            class="text-20"
          />
        </div>
      </div>
      <nav class="flex min-h-0 flex-1 flex-col gap-1 px-2 py-2">
        <button
          v-for="entry in ENTRIES"
          :key="entry.key"
          type="button"
          :data-key="entry.key"
          class="group flex h-11 w-full shrink-0 cursor-pointer select-none items-center justify-center gap-3 rounded-container px-2 transition-colors"
          :class="entry.key === activeKey ? 'bg-surface-selected text-primary-text' : 'text-secondary hover:bg-surface-hover hover:text-strong'"
          @mouseenter="onRowEnter(entry)"
        >
          <span class="relative flex items-center justify-center">
            <app-icon
              :name="entry.icon"
              class="text-18"
            />
            <span
              v-if="entry.badge"
              class="absolute -right-2 -top-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-error px-1 text-11 font-medium text-inverse ring-2 ring-surface"
            >{{ entry.badge }}</span>
          </span>
          <span class="text-14 font-medium">{{ entry.label }}</span>
        </button>
      </nav>
      <div class="flex h-12 shrink-0 items-center justify-center border-t border-divider">
        <app-icon-button
          name="chevrons-left"
          label="收起侧栏"
        />
      </div>
    </aside>
    <div class="relative min-w-0 flex-1 overflow-hidden bg-canvas">
      <main class="flex h-full items-center justify-end px-10">
        <section class="w-full max-w-96 rounded-container border border-divider bg-surface p-6 shadow-card">
          <p class="text-16 font-semibold text-strong">
            侧边栏浮层面板 · 样式演示
          </p>
          <p class="mt-2 text-13 text-secondary">
            侧栏 112px，图标在左、两字词在右成组居中；悬停任意入口，右侧浮出对应面板，指针移出后回到「档案」钉住态。
          </p>
          <ul class="mt-4 flex list-disc flex-col gap-1.5 pl-5 text-13 text-secondary">
            <li>图标与标签成组水平、垂直居中，选中项主色底、悬停态轻灰底。</li>
            <li>多分区面板双列排布，单页入口只浮一行文字，无分区标题。</li>
            <li>「规划中」入口为禁用占位，不可点击。</li>
          </ul>
        </section>
      </main>
      <div
        ref="panelEl"
        class="fly-panel absolute left-2 z-(--bp-z-dropdown) w-fit select-none overflow-hidden rounded-overlay border border-divider bg-surface-elevated shadow-overlay"
        :style="{ top: `${panelTop}px` }"
        @mouseenter="cancelReset"
        @mouseleave="scheduleReset"
      >
        <div
          :key="activeKey"
          class="panel-in flex flex-col"
        >
          <template v-if="active">
            <div
              class="flex gap-x-6 gap-y-4"
              :class="active.leaf ? 'p-2' : 'p-3'"
            >
              <div
                v-for="section in active.sections"
                :key="section.key"
                class="flex w-44 flex-col"
              >
                <p
                  v-if="!active.leaf"
                  class="px-2 pb-1.5 text-12 font-medium text-aux"
                >
                  {{ section.title }}
                </p>
                <div class="flex flex-col gap-0.5">
                  <button
                    v-for="page in section.pages"
                    :key="page.key"
                    type="button"
                    :disabled="page.reserved"
                    class="flex h-9 w-full items-center justify-between gap-2 whitespace-nowrap rounded-control px-2 text-14 transition-colors"
                    :class="page.reserved ? 'cursor-default text-aux' : 'cursor-pointer text-body hover:bg-surface-hover'"
                  >
                    <span class="truncate">{{ page.label }}</span>
                    <span
                      v-if="page.reserved"
                      class="shrink-0 text-12 text-placeholder"
                    >规划中</span>
                    <span
                      v-else-if="page.badge"
                      class="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-error px-1 text-11 font-medium text-inverse"
                    >{{ page.badge }}</span>
                  </button>
                </div>
              </div>
            </div>
          </template>
        </div>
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
  badge?: number;
  reserved?: boolean;
}

interface PanelSection {
  key: string;
  title: string;
  pages: PanelPage[];
}

interface PanelEntry {
  key: string;
  label: string;
  icon: IconName;
  badge?: number;
  leaf?: boolean;
  sections: PanelSection[];
}

const ENTRIES: PanelEntry[] = [
  {
    key: 'dashboard',
    label: '首页',
    icon: 'home',
    leaf: true,
    sections: [
      { key: 'main', title: '', pages: [{ key: 'dashboard-page', label: '仪表盘' }] },
    ],
  },
  {
    key: 'stock',
    label: '库存',
    icon: 'package',
    badge: 3,
    leaf: true,
    sections: [
      { key: 'main', title: '', pages: [{ key: 'stock-page', label: '实时库存', badge: 3 }] },
    ],
  },
  {
    key: 'sale',
    label: '销售',
    icon: 'shopping-cart',
    sections: [
      {
        key: 'biz',
        title: '销售业务',
        pages: [
          { key: 'sale-new', label: '销售开单' },
          { key: 'sale-list', label: '销售单列表' },
          { key: 'sale-return', label: '销售退货' },
        ],
      },
      {
        key: 'analysis',
        title: '销售分析',
        pages: [
          { key: 'sale-summary', label: '销售汇总', reserved: true },
          { key: 'sale-rank', label: '销售排行', reserved: true },
        ],
      },
    ],
  },
  {
    key: 'archive',
    label: '档案',
    icon: 'archive',
    sections: [
      {
        key: 'product',
        title: '商品档案',
        pages: [
          { key: 'product', label: '商品管理' },
          { key: 'product-brand', label: '品牌管理' },
          { key: 'product-unit', label: '单位管理' },
        ],
      },
      {
        key: 'customer',
        title: '客户档案',
        pages: [{ key: 'customer', label: '客户管理' }],
      },
    ],
  },
  {
    key: 'flow',
    label: '流水',
    icon: 'repeat',
    leaf: true,
    sections: [
      { key: 'main', title: '', pages: [{ key: 'flow-page', label: '出入库流水' }] },
    ],
  },
  {
    key: 'purchase',
    label: '采购',
    icon: 'truck',
    sections: [
      {
        key: 'biz',
        title: '采购业务',
        pages: [
          { key: 'purchase-order', label: '采购单', reserved: true },
          { key: 'purchase-return', label: '采购退货', reserved: true },
        ],
      },
      {
        key: 'base',
        title: '基础数据',
        pages: [
          { key: 'purchase-supplier', label: '供应商管理', reserved: true },
          { key: 'purchase-supplier-cat', label: '供应商分类', reserved: true },
        ],
      },
    ],
  },
  {
    key: 'system',
    label: '系统',
    icon: 'settings',
    sections: [
      { key: 'account', title: '账号', pages: [{ key: 'system-user', label: '用户管理' }] },
      { key: 'audit', title: '审计', pages: [{ key: 'system-audit', label: '操作日志' }] },
    ],
  },
];

const DEFAULT_KEY = 'archive';
const RESET_DELAY = 140;

const rootEl = ref<HTMLElement | null>(null);
const sidebarEl = ref<HTMLElement | null>(null);
const panelEl = ref<HTMLElement | null>(null);
const activeKey = ref(DEFAULT_KEY);
const panelTop = ref(12);
let resetTimer: number | undefined;

const active = computed(() => ENTRIES.find((entry) => entry.key === activeKey.value));

function cancelReset() {
  if (resetTimer === undefined) return;
  window.clearTimeout(resetTimer);
  resetTimer = undefined;
}

function scheduleReset() {
  cancelReset();
  resetTimer = window.setTimeout(() => {
    resetTimer = undefined;
    resetToDefault();
  }, RESET_DELAY);
}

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
  cancelReset();
  if (entry.key === activeKey.value) return;
  activeKey.value = entry.key;
  void nextTick(syncPanel);
}

function resetToDefault() {
  cancelReset();
  if (activeKey.value === DEFAULT_KEY) return;
  activeKey.value = DEFAULT_KEY;
  void nextTick(syncPanel);
}

onMounted(() => {
  void nextTick(syncPanel);
  window.addEventListener('resize', syncPanel);
});

onBeforeUnmount(() => {
  cancelReset();
  window.removeEventListener('resize', syncPanel);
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
    transform: translateX(-4px);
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
