<template>
  <main class="min-h-screen bg-canvas">
    <div class="mx-auto max-w-form space-y-6 px-8 py-8">
      <header class="space-y-2">
        <h1 class="text-20 font-extrabold text-strong">
          控件规格 · 按钮 / 输入框 / 下拉
        </h1>
        <p class="text-13 text-secondary">
          Naive UI 经 naive-theme 钉色：五色 base 600 / hover 500 / pressed 700，输入与下拉的 hover/focus 不做覆盖、走 Naive 原生规则（悬停描边上主色 500，聚焦描边 500 + 2px 主色环），圆角走控件档 8px，禁用为 Naive 原生透明度衰减。
        </p>
      </header>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          实心按钮 · 五色 + 次操作
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          <n-button
            v-for="h in hues"
            :key="h.key"
            :type="h.key"
          >
            {{ h.label }}
          </n-button>
          <n-button>次操作</n-button>
        </div>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          primary 交互态（定格列 = 实例级 overrides 钉成常驻外观）
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div
            v-for="s in primaryStates"
            :key="s.label"
            class="flex flex-col items-center gap-2"
          >
            <n-button
              type="primary"
              :theme-overrides="s.overrides"
            >
              新建采购单
            </n-button>
            <span class="text-12 text-aux">{{ s.label }}</span>
          </div>
        </div>
        <p class="text-13 text-secondary">
          真实交互态请直接把鼠标悬停到上面的实心按钮上（hover 变亮 500、按下变深 700）。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          五色 hover 定格对照（同一时刻的悬停观感）
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div
            v-for="h in hues"
            :key="h.key"
            class="flex flex-col items-center gap-2"
          >
            <n-button
              :type="h.key"
              :theme-overrides="stuckHue(h.key, h.tier.hover)"
            >
              {{ h.label }}
            </n-button>
            <span class="text-12 text-aux">{{ h.label }} hover 500</span>
          </div>
        </div>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          形态变体（primary / default）
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          <n-button
            type="primary"
            secondary
          >
            secondary
          </n-button>
          <n-button
            type="primary"
            dashed
          >
            dashed
          </n-button>
          <n-button
            type="primary"
            text
          >
            text
          </n-button>
          <n-button
            type="primary"
            quaternary
          >
            quaternary
          </n-button>
          <n-button
            type="primary"
            circle
          >
            圆
          </n-button>
          <n-button secondary>
            secondary
          </n-button>
          <n-button dashed>
            dashed
          </n-button>
          <n-button text>
            text
          </n-button>
          <n-button quaternary>
            quaternary
          </n-button>
          <n-button circle>
            圆
          </n-button>
        </div>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          尺寸（small 28 / medium 34 / large 40）
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          <n-button
            type="primary"
            size="small"
          >
            small
          </n-button>
          <n-button
            type="primary"
            size="medium"
          >
            medium
          </n-button>
          <n-button
            type="primary"
            size="large"
          >
            large
          </n-button>
        </div>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          禁用与加载
        </h2>
        <div class="flex flex-wrap items-center gap-3">
          <n-button
            type="primary"
            disabled
          >
            新建采购单
          </n-button>
          <n-button
            type="error"
            disabled
          >
            作废单据
          </n-button>
          <n-button disabled>
            次操作
          </n-button>
          <n-button
            type="primary"
            loading
          >
            提交中
          </n-button>
        </div>
      </section>
      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          输入框 · 基础态（定格列 = 实例级 overrides 钉成常驻外观）
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">常规（placeholder 500）</span>
            <n-input
              v-model:value="emptyValue"

              placeholder="输入 SKU / 名称"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">有值</span>
            <n-input
              v-model:value="filledValue"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">hover 定格 500</span>
            <n-input
              v-model:value="filledValue"

              :theme-overrides="inputHoverPin"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">focus 定格 500 + 环</span>
            <n-input
              v-model:value="filledValue"

              :theme-overrides="inputFocusPin"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">禁用</span>
            <n-input
              value="不锈钢货架 A 型"

              disabled
            />
          </div>
        </div>
        <p class="text-13 text-secondary">
          真实交互请直接点进第一个输入框（悬停描边上主色 500，聚焦描边 500 + 2px 主色环；定格列只能钉住描边，环需实际聚焦查看）。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          输入框 · 校验态 / 尺寸 / 多行
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">status=error</span>
            <n-input
              v-model:value="errorValue"

              status="error"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">status=warning</span>
            <n-input
              v-model:value="warningValue"

              status="warning"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">status=success</span>
            <n-input
              v-model:value="successValue"

              status="success"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">size=small</span>
            <n-input
              v-model:value="filledValue"

              size="small"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">size=large</span>
            <n-input
              v-model:value="filledValue"

              size="large"
            />
          </div>
        </div>
        <n-input
          v-model:value="longValue"
          type="textarea"
          placeholder="多行备注…"
        />
        <p class="text-13 text-secondary">
          status=success 无视觉是 Naive 原生行为（Input 仅实现 warning/error 两档 status），非主题缺失。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          下拉选择 · 基础态（定格列 = 实例级 overrides 钉成常驻外观）
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">常规（placeholder 500）</span>
            <n-select
              v-model:value="emptySelect"

              :options="categoryOptions"
              placeholder="选择分类"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">单选有值</span>
            <n-select
              v-model:value="singleSelect"

              :options="categoryOptions"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">hover 定格 500</span>
            <n-select
              v-model:value="singleSelect"

              :options="categoryOptions"
              :theme-overrides="selectHoverPin"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">focus 定格 500 + 环</span>
            <n-select
              v-model:value="singleSelect"

              :options="categoryOptions"
              :theme-overrides="selectFocusPin"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">禁用</span>
            <n-select
              value="五金"

              :options="categoryOptions"
              disabled
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">多选标签（max 2）</span>
            <n-select
              v-model:value="multiSelect"

              :options="categoryOptions"
              multiple
              :max-tag-count="2"
            />
          </div>
        </div>
        <p class="text-13 text-secondary">
          下拉面板与菜单项颜色由 theme-vars 全量供源，选中项为 primary-600；面板圆角 8px、选项高亮 4px（naive-patches 分化，见 frontend.md）；真实交互请直接点开面板。
        </p>
      </section>

      <section class="space-y-4 rounded-container border border-divider bg-surface p-5">
        <h2 class="text-16 font-semibold text-strong">
          下拉选择 · 校验态
        </h2>
        <div class="flex flex-wrap items-start gap-8">
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">status=error</span>
            <n-select
              v-model:value="singleSelect"

              :options="categoryOptions"
              status="error"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">status=warning</span>
            <n-select
              v-model:value="singleSelect"

              :options="categoryOptions"
              status="warning"
            />
          </div>
          <div class="flex w-60 shrink-0 flex-col gap-2">
            <span class="text-12 text-aux">status=success</span>
            <n-select
              v-model:value="singleSelect"

              :options="categoryOptions"
              status="success"
            />
          </div>
        </div>
        <p class="text-13 text-secondary">
          status=success 无视觉是 Naive 原生行为（InternalSelection 仅实现 warning/error 两档 status），非主题缺失。
        </p>
      </section>
    </div>
  </main>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { NButton, NInput, NSelect } from 'naive-ui';
import type { GlobalThemeOverrides } from 'naive-ui';
import { error, info, primary, success, warning, withAlpha } from '@/styles/tokens';

defineOptions({ name: 'StyleButton' });

const emptyValue = ref('');
const filledValue = ref('不锈钢货架 A 型');
const errorValue = ref('HW-0000');
const warningValue = ref('批号即将到期');
const successValue = ref('校验通过');
const longValue = ref('');
const emptySelect = ref(null);
const singleSelect = ref('五金');
const multiSelect = ref(['五金', '耗材', '玻璃器皿']);

const categoryOptions = [
  { label: '五金', value: '五金' },
  { label: '耗材', value: '耗材' },
  { label: '玻璃器皿', value: '玻璃器皿' },
  { label: '包装', value: '包装' },
];

const inputHoverPin: NonNullable<GlobalThemeOverrides['Input']> = {
  border: `1px solid ${primary.hover}`,
};
const inputFocusPin: NonNullable<GlobalThemeOverrides['Input']> = {
  border: `1px solid ${primary.hover}`,
  borderFocus: `1px solid ${primary.hover}`,
  boxShadowFocus: `0 0 0 2px ${withAlpha(primary.base, 0.2)}`,
};
const selectHoverPin: NonNullable<GlobalThemeOverrides['Select']> = {
  peers: {
    InternalSelection: {
      border: `1px solid ${primary.hover}`,
    },
  },
};
const selectFocusPin: NonNullable<GlobalThemeOverrides['Select']> = {
  peers: {
    InternalSelection: {
      border: `1px solid ${primary.hover}`,
      borderFocus: `1px solid ${primary.hover}`,
      boxShadowFocus: `0 0 0 2px ${withAlpha(primary.base, 0.2)}`,
    },
  },
};

type HueKey = 'primary' | 'info' | 'success' | 'warning' | 'error';
type HueTier = Record<'base' | 'hover' | 'pressed' | 'bg' | 'surface' | 'border' | 'text', string>;

type HueDef = { key: HueKey; label: string; tier: HueTier };

const hues: HueDef[] = [
  { key: 'primary', label: '新建采购单', tier: primary },
  { key: 'info', label: '标记在途', tier: info },
  { key: 'success', label: '确认入库', tier: success },
  { key: 'warning', label: '生成预警', tier: warning },
  { key: 'error', label: '作废单据', tier: error },
];

function stuckHue(key: HueKey, color: string): GlobalThemeOverrides {
  return {
    common: {
      [`${key}Color`]: color,
      [`${key}ColorHover`]: color,
      [`${key}ColorPressed`]: color,
      [`${key}ColorSuppl`]: color,
    },
  } as GlobalThemeOverrides;
}

const primaryStates: Array<{ label: string; overrides: GlobalThemeOverrides | undefined }> = [
  { label: '常规 600', overrides: undefined },
  { label: 'hover 定格 500', overrides: stuckHue('primary', primary.hover) },
  { label: 'pressed 定格 700', overrides: stuckHue('primary', primary.pressed) },
  { label: 'focus 定格（naive 无环，观感同 hover）', overrides: stuckHue('primary', primary.hover) },
];
</script>
