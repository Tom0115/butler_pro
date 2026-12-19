<template>
  <div
    v-bind="tabAttrs"
    class="tb-skin flex h-7 flex-none cursor-pointer select-none items-center gap-1 rounded-chip px-3 text-14 transition-colors"
    :class="
      active
        ? 'bg-(--tb-pill-active) text-(--tb-pill-active-text)'
        : 'text-(--bp-ink-strong) hover:bg-(--tb-pill-hover)'
    "
    @click="onClick"
    @contextmenu.prevent="onContextMenu"
  >
    <app-icon
      v-if="tab.affix"
      name="home"
      class="text-14"
    />
    <span class="max-w-40 truncate">{{ title }}</span>
    <app-icon-button
      v-if="closable"
      as="span"
      name="x"
      label="关闭页签"
      size="xs"
      class="text-(--bp-icon-placeholder) hover:bg-(--tb-close-hover) hover:text-(--bp-icon-secondary) active:bg-(--tb-close-pressed) active:text-(--bp-icon-secondary)"
      :class="TAB_CLOSE_CLASS"
      @click.stop="onClose"
    />
  </div>
</template>

<script setup lang="ts">
import { isClosable, tabTitleOf, type TabRecord } from '@/stores/tabbar';
import { TAB_CLOSE_CLASS, tabElementAttrs } from './tabbar-dom';

defineOptions({ name: 'TabbarStripItem' });

const props = defineProps<{
  tab: TabRecord;
  active: boolean;
}>();

const emit = defineEmits<{
  activate: [tab: TabRecord];
  close: [tab: TabRecord];
  contextmenu: [event: MouseEvent, tab: TabRecord];
}>();

const tabAttrs = computed(() => tabElementAttrs(props.tab, props.active));
const title = computed(() => tabTitleOf(props.tab));
const closable = computed(() => isClosable(props.tab));

function onClick() {
  if (props.active) return;
  emit('activate', props.tab);
}

function onClose() {
  emit('close', props.tab);
}

function onContextMenu(event: MouseEvent) {
  emit('contextmenu', event, props.tab);
}
</script>

<style scoped src="./tabbar.css"></style>
