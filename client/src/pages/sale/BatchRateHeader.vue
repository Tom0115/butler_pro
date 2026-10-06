<script setup lang="ts">
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';

/**
 * 列头批量涂刷器（2026-10-06 二次定稿）：挂在折扣率/税率列头上的轻量入口——常驻一枚
 * 13px 涂刷图标（弱色、hover 加深，flex-none 不占标题截断预算），点击弹 n-popover
 * 涂刷器（锚列头正下方、点击外部即关）。弹层即聚焦输入：打字 + 回车 = 一次涂刷，
 * Esc 关闭。输入值页面会话内记忆（弹层即组件实例存活期）——补录商品行后重开弹层，
 * 回车即按上次值补刷（仅刷行生效行后，后录入的行回基线，记忆把补刷压到两个动作）。
 * 校验语义由 apply 回调单裁：返回落格值 = 成功（回写输入框显示=生效、关弹层），
 * 返回 null = 非法（调用方已 toast，弹层保持开着等改）。
 */
defineOptions({ name: 'SaleBatchRateHeader' });

const props = defineProps<{
  /** 无障碍名/悬停提示（如"批量设置折扣率"） */
  label: string;
  /** 输入占位（如"如 75"） */
  placeholder: string;
  /** 行生效行数 = 作用范围实时提示；0 = 无可刷行（应用禁用） */
  count: number;
  /** 应用回调：入参原始输入文本，返回钳后落格值或 null（非法） */
  apply: (raw: string) => number | null;
}>();

const show = ref(false);
const value = ref('');
const inputRef = ref<{ focus: () => void } | null>(null);

// 弹层即聚焦输入（键盘流：点图标 → 打字 → 回车）
watch(show, (v) => {
  if (v) nextTick(() => inputRef.value?.focus());
});

function onApply() {
  if (props.count === 0) return;
  const applied = props.apply(value.value);
  if (applied == null) return;
  value.value = String(applied);
  show.value = false;
}
</script>

<template>
  <n-popover
    v-model:show="show"
    trigger="click"
    placement="bottom-start"
  >
    <template #trigger>
      <button
        type="button"
        class="ml-[4px] flex flex-none cursor-pointer items-center rounded px-[2px] py-[2px] text-zinc-400 transition-colors hover:text-zinc-600"
        :class="{ 'text-zinc-600': show }"
        :title="label"
        :aria-label="label"
        @click.stop
      >
        <ui-icon
          name="paintbrush"
          :size="13"
        />
      </button>
    </template>
    <div class="flex w-[236px] flex-col gap-[8px]">
      <div class="flex items-center gap-[8px]">
        <span class="flex-none text-zinc-500">批量设为</span>
        <n-input
          ref="inputRef"
          v-model:value="value"
          size="small"
          :placeholder="placeholder"
          :input-props="{ inputmode: 'decimal' }"
          @keyup.enter="onApply"
          @keydown.esc="show = false"
        >
          <template #suffix>
            %
          </template>
        </n-input>
        <n-button
          size="small"
          type="primary"
          class="flex-none"
          :disabled="count === 0"
          @click="onApply"
        >
          应用
        </n-button>
      </div>
      <div class="text-xs text-zinc-400">
        {{ count > 0 ? `仅刷已录商品的行 · 当前 ${count} 行` : '先录入商品，再批量设置' }}
      </div>
    </div>
  </n-popover>
</template>
