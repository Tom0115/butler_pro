<template>
  <div
    ref="rootEl"
    class="relative flex h-full overflow-hidden"
    @mouseenter="cancelReset"
    @mouseleave="resetToDefault"
  >
    <aside
      ref="sidebarEl"
      class="flex w-26 shrink-0 flex-col border-r border-divider bg-surface"
      @mouseleave="scheduleReset"
    >
      <div class="flex h-14 shrink-0 items-center justify-center">
        <div
          class="flex size-10 items-center justify-center rounded-container bg-primary text-icon-inverse"
        >
          <app-icon
            name="sparkles"
            class="text-24"
          />
        </div>
      </div>
      <nav class="flex min-h-0 flex-1 flex-col gap-1.5 px-2 py-2">
        <button
          v-for="entry in ENTRIES"
          :key="entry.key"
          type="button"
          :data-key="entry.key"
          class="group flex h-12 w-full shrink-0 cursor-pointer select-none items-center justify-center gap-2 rounded-container px-2 transition-colors"
          :class="entry.key === activeKey ? 'bg-surface-selected text-primary-text' : 'text-strong hover:bg-surface-hover'"
          @mouseenter="onRowEnter(entry)"
        >
          <app-icon
            :name="entry.icon"
            class="text-20"
          />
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
            侧栏图标在左、两字词在右成组居中；悬停任意入口，右侧浮出对应面板，指针移出后回到「档案」钉住态。
          </p>
          <ul class="mt-4 flex list-disc flex-col gap-1.5 pl-5 text-13 text-secondary">
            <li>入口选中主色底、悬停轻灰底；面板含模块头、分区小卡与页面图标。</li>
            <li>多分区面板双列小卡排布，单页入口为单卡快捷入口。</li>
            <li>「规划中」入口为禁用占位，配灰底标签，不可点击。</li>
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
            <div class="flex items-center gap-3 border-b border-divider px-3 py-3">
              <div class="flex size-10 shrink-0 items-center justify-center rounded-container bg-primary-bg text-primary-text">
                <app-icon
                  :name="active.icon"
                  class="text-20"
                />
              </div>
              <div class="min-w-0 flex-1">
                <p class="text-16 font-semibold text-strong">
                  {{ active.label }}
                </p>
                <p class="mt-0.5 text-12 text-secondary">
                  {{ active.desc }}
                </p>
              </div>
            </div>
            <div
              class="flex gap-2 p-3"
              :class="active.leaf ? 'w-64' : 'w-fit'"
            >
              <div
                v-for="section in active.sections"
                :key="section.key"
                class="flex flex-col gap-1 rounded-container bg-canvas p-2"
                :class="active.leaf ? 'w-full' : 'w-48'"
              >
                <p
                  v-if="!active.leaf"
                  class="px-2 pt-0.5 text-14 font-semibold text-strong"
                >
                  {{ section.title }}
                </p>
                <div class="flex flex-col gap-1">
                  <button
                    v-for="page in section.pages"
                    :key="page.key"
                    type="button"
                    :disabled="page.reserved"
                    class="flex h-10 w-full items-center gap-2 rounded-control px-2 text-left text-14 transition"
                    :class="page.reserved ? 'cursor-default text-secondary' : 'cursor-pointer text-body hover:bg-surface hover:shadow-subtle'"
                  >
                    <app-icon
                      :name="page.icon"
                      class="shrink-0 text-16"
                    />
                    <span class="min-w-0 flex-1 truncate">{{ page.label }}</span>
                    <span
                      v-if="page.reserved"
                      class="inline-flex h-5 shrink-0 items-center rounded-chip bg-surface-sunken px-1.5 text-12 font-medium text-secondary"
                    >规划中</span>
                    <span
                      v-else-if="page.badge"
                      class="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-error-bg px-1.5 text-12 font-medium text-error-text"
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
  icon: IconName;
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
  desc: string;
  icon: IconName;
  leaf?: boolean;
  sections: PanelSection[];
}

const ENTRIES: PanelEntry[] = [
  {
    key: 'dashboard',
    label: '首页',
    desc: '经营概览与关键指标',
    icon: 'home',
    leaf: true,
    sections: [
      {
        key: 'main',
        title: '',
        pages: [{ key: 'dashboard-page', label: '仪表盘', icon: 'home' }],
      },
    ],
  },
  {
    key: 'stock',
    label: '库存',
    desc: '实时库存与预警跟踪',
    icon: 'package',
    leaf: true,
    sections: [
      {
        key: 'main',
        title: '',
        pages: [{ key: 'stock-page', label: '实时库存', icon: 'package', badge: 3 }],
      },
    ],
  },
  {
    key: 'sale',
    label: '销售',
    desc: '开单、退货与销售分析',
    icon: 'shopping-cart',
    sections: [
      {
        key: 'biz',
        title: '销售业务',
        pages: [
          { key: 'sale-new', label: '销售开单', icon: 'shopping-cart' },
          { key: 'sale-list', label: '销售单列表', icon: 'list' },
          { key: 'sale-return', label: '销售退货', icon: 'corner-up-left' },
        ],
      },
      {
        key: 'analysis',
        title: '销售分析',
        pages: [
          { key: 'sale-summary', label: '销售汇总', icon: 'file-text', reserved: true },
          { key: 'sale-rank', label: '销售排行', icon: 'award', reserved: true },
        ],
      },
    ],
  },
  {
    key: 'archive',
    label: '档案',
    desc: '商品与客户基础资料',
    icon: 'archive',
    sections: [
      {
        key: 'product',
        title: '商品档案',
        pages: [
          { key: 'product', label: '商品管理', icon: 'package' },
          { key: 'product-brand', label: '品牌管理', icon: 'tag' },
          { key: 'product-unit', label: '单位管理', icon: 'ruler' },
        ],
      },
      {
        key: 'customer',
        title: '客户档案',
        pages: [{ key: 'customer', label: '客户管理', icon: 'users' }],
      },
    ],
  },
  {
    key: 'flow',
    label: '流水',
    desc: '出入库明细与追溯',
    icon: 'repeat',
    leaf: true,
    sections: [
      {
        key: 'main',
        title: '',
        pages: [{ key: 'flow-page', label: '出入库流水', icon: 'repeat' }],
      },
    ],
  },
  {
    key: 'purchase',
    label: '采购',
    desc: '采购业务与供应商资料',
    icon: 'truck',
    sections: [
      {
        key: 'biz',
        title: '采购业务',
        pages: [
          { key: 'purchase-order', label: '采购单', icon: 'file-text', reserved: true },
          { key: 'purchase-return', label: '采购退货', icon: 'corner-up-left', reserved: true },
        ],
      },
      {
        key: 'base',
        title: '基础数据',
        pages: [
          { key: 'purchase-supplier', label: '供应商管理', icon: 'truck', reserved: true },
          { key: 'purchase-supplier-cat', label: '供应商分类', icon: 'tag', reserved: true },
        ],
      },
    ],
  },
  {
    key: 'system',
    label: '系统',
    desc: '账号管理与操作审计',
    icon: 'settings',
    sections: [
      {
        key: 'account',
        title: '账号',
        pages: [{ key: 'system-user', label: '用户管理', icon: 'user' }],
      },
      {
        key: 'audit',
        title: '审计',
        pages: [{ key: 'system-audit', label: '操作日志', icon: 'file-text' }],
      },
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
