<template>
  <main class="min-h-screen bg-canvas">
    <div class="mx-auto max-w-form space-y-6 px-8 py-8">
      <header class="space-y-2">
        <h1 class="text-20 font-extrabold text-strong">
          按钮规格 · 全状态
        </h1>
        <p class="text-13 text-secondary">
          Naive UI 按钮经 naive-theme 钉色：五色 base 600 / hover 500 / pressed 700，圆角走控件档 8px，禁用为 Naive 原生透明度衰减。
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
    </div>
  </main>
</template>

<script setup lang="ts">
import { NButton } from 'naive-ui';
import type { GlobalThemeOverrides } from 'naive-ui';
import { error, focusRing, info, line, primary, success, warning } from '@/styles/tokens';

defineOptions({ name: 'StyleButton' });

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

const focusOverrides: GlobalThemeOverrides = {
  Button: {
    boxShadowFocus: focusRing,
    borderFocus: `1px solid ${line.interactive}`,
  },
};

const primaryStates: Array<{ label: string; overrides: GlobalThemeOverrides | undefined }> = [
  { label: '常规 600', overrides: undefined },
  { label: 'hover 定格 500', overrides: stuckHue('primary', primary.hover) },
  { label: 'pressed 定格 700', overrides: stuckHue('primary', primary.pressed) },
  { label: 'focus 定格 环', overrides: focusOverrides },
];
</script>
