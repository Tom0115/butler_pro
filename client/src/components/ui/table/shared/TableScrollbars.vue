<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  scrollForThumbOffset,
  scrollThumbGeometry,
  thumbOffsetForPointer,
  type ScrollbarInput,
} from './scrollbar';

defineOptions({ name: 'TableScrollbars' });

type Axis = 'vertical' | 'horizontal';

const props = withDefaults(
  defineProps<{
    wrapEl: HTMLElement | null;
    trigger?: 'hover' | 'none';
    mode?: 'overlay' | 'strip';
    axis?: 'both' | 'vertical' | 'horizontal';
  }>(),
  { trigger: 'none', mode: 'overlay', axis: 'both' },
);

const verticalState = ref({ viewport: 0, content: 0, offset: 0 });
const horizontalState = ref({ viewport: 0, content: 0, offset: 0 });
const vTrackEl = ref<HTMLElement | null>(null);
const hTrackEl = ref<HTMLElement | null>(null);
const hovered = ref(false);
const dragging = ref(false);

const active = computed(
  () => props.mode === 'strip' || props.trigger !== 'hover' || hovered.value || dragging.value,
);

function inputOf(axis: Axis): ScrollbarInput {
  const state = axis === 'vertical' ? verticalState.value : horizontalState.value;
  const track =
    axis === 'vertical'
      ? (vTrackEl.value?.clientHeight ?? 0)
      : (hTrackEl.value?.clientWidth ?? 0);
  return { ...state, track: track > 0 ? track : state.viewport };
}

const verticalThumb = computed(() => scrollThumbGeometry(inputOf('vertical')));
const horizontalThumb = computed(() => scrollThumbGeometry(inputOf('horizontal')));

function headerHeightOf(el: HTMLElement): number {
  const style = getComputedStyle(el);
  for (const name of ['--pt-head-h', '--pt-row-h']) {
    const px = Number.parseFloat(style.getPropertyValue(name));
    if (Number.isFinite(px) && px > 0) return px;
  }
  return 0;
}

function measure(): void {
  const el = props.wrapEl;
  if (!el) {
    verticalState.value = { viewport: 0, content: 0, offset: 0 };
    horizontalState.value = { viewport: 0, content: 0, offset: 0 };
    return;
  }
  const header = headerHeightOf(el);
  verticalState.value = {
    viewport: Math.max(0, el.clientHeight - header),
    content: Math.max(0, el.scrollHeight - header),
    offset: el.scrollTop,
  };
  horizontalState.value = {
    viewport: el.clientWidth,
    content: el.scrollWidth,
    offset: el.scrollLeft,
  };
}

interface TrackDrag {
  axis: Axis;
  pointerId: number;
  startClient: number;
  startThumb: number;
  input: ScrollbarInput;
  thumbSize: number;
}

let drag: TrackDrag | null = null;
let removeDragListeners: (() => void) | null = null;
let observedEl: HTMLElement | null = null;
let hoverEl: HTMLElement | null = null;
let resizeObserver: ResizeObserver | null = null;

function clientOf(axis: Axis, event: PointerEvent): number {
  return axis === 'vertical' ? event.clientY : event.clientX;
}

function applyScroll(axis: Axis, offset: number): void {
  const el = props.wrapEl;
  if (!el) return;
  if (axis === 'vertical') el.scrollTop = offset;
  else el.scrollLeft = offset;
  measure();
}

function endDrag(): void {
  removeDragListeners?.();
  removeDragListeners = null;
  drag = null;
  dragging.value = false;
}

function beginDrag(
  axis: Axis,
  pointerId: number,
  startClient: number,
  startThumb: number,
  input: ScrollbarInput,
): void {
  endDrag();
  dragging.value = true;
  const thumb = scrollThumbGeometry({ ...input, offset: 0 });
  drag = { axis, pointerId, startClient, startThumb, input, thumbSize: thumb.size };
  const onMove = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const delta = clientOf(drag.axis, event) - drag.startClient;
    const travel = Math.max(0, drag.input.track - drag.thumbSize);
    const nextThumb = Math.min(travel, Math.max(0, drag.startThumb + delta));
    applyScroll(drag.axis, scrollForThumbOffset(drag.input, nextThumb));
  };
  const onEnd = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onEnd);
  window.addEventListener('pointercancel', onEnd);
  removeDragListeners = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onEnd);
    window.removeEventListener('pointercancel', onEnd);
  };
}

function onThumbPointerDown(axis: Axis, event: PointerEvent): void {
  if (event.button !== 0) return;
  if (!props.wrapEl) return;
  event.preventDefault();
  const input = inputOf(axis);
  const thumb = scrollThumbGeometry(input);
  if (!thumb.visible) return;
  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  beginDrag(axis, event.pointerId, clientOf(axis, event), thumb.offset, input);
}

function onTrackPointerDown(axis: Axis, event: PointerEvent): void {
  if (event.button !== 0) return;
  if (!props.wrapEl) return;
  const trackEl = event.currentTarget as HTMLElement;
  event.preventDefault();
  const rect = trackEl.getBoundingClientRect();
  const pointer = axis === 'vertical' ? event.clientY - rect.top : event.clientX - rect.left;
  const input = inputOf(axis);
  const thumb = scrollThumbGeometry(input);
  if (!thumb.visible) return;
  const thumbOffset = thumbOffsetForPointer(input, pointer);
  applyScroll(axis, scrollForThumbOffset(input, thumbOffset));
  trackEl.setPointerCapture?.(event.pointerId);
  beginDrag(axis, event.pointerId, clientOf(axis, event), thumbOffset, input);
}

function onHoverEnter(): void {
  hovered.value = true;
}

function onHoverLeave(): void {
  hovered.value = false;
}

function bind(): void {
  if (observedEl) observedEl.removeEventListener('scroll', measure);
  if (hoverEl) {
    hoverEl.removeEventListener('mouseenter', onHoverEnter);
    hoverEl.removeEventListener('mouseleave', onHoverLeave);
  }
  resizeObserver?.disconnect();
  resizeObserver = null;
  observedEl = props.wrapEl;
  hoverEl = props.wrapEl?.closest<HTMLElement>('.pt-body') ?? props.wrapEl;
  hovered.value = false;
  if (!observedEl) {
    measure();
    return;
  }
  if (hoverEl) {
    hoverEl.addEventListener('mouseenter', onHoverEnter);
    hoverEl.addEventListener('mouseleave', onHoverLeave);
  }
  observedEl.addEventListener('scroll', measure, { passive: true });
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(observedEl);
    if (observedEl.firstElementChild instanceof Element)
      resizeObserver.observe(observedEl.firstElementChild);
  }
  measure();
}

watch(() => props.wrapEl, bind, { flush: 'post' });

onMounted(bind);

onBeforeUnmount(() => {
  endDrag();
  if (observedEl) observedEl.removeEventListener('scroll', measure);
  if (hoverEl) {
    hoverEl.removeEventListener('mouseenter', onHoverEnter);
    hoverEl.removeEventListener('mouseleave', onHoverLeave);
  }
  resizeObserver?.disconnect();
});

defineExpose({ refresh: measure });
</script>

<template>
  <div
    v-show="
      mode !== 'strip' ||
        (axis === 'vertical' ? verticalThumb.visible : horizontalThumb.visible)
    "
    class="pt-scrollbars"
    :class="{
      'is-active': active,
      'is-strip': mode === 'strip',
      'is-axis-vertical': axis === 'vertical',
    }"
  >
    <div
      v-if="axis !== 'horizontal'"
      ref="vTrackEl"
      class="pt-scroll-v"
      @pointerdown="onTrackPointerDown('vertical', $event)"
    >
      <div
        v-show="verticalThumb.visible"
        class="pt-scroll-thumb pt-scroll-thumb-v"
        :style="{
          height: `${verticalThumb.size}px`,
          transform: `translateY(${verticalThumb.offset}px)`,
        }"
        @pointerdown.stop="onThumbPointerDown('vertical', $event)"
      />
    </div>
    <div
      v-if="axis !== 'vertical'"
      ref="hTrackEl"
      class="pt-scroll-h"
      @pointerdown="onTrackPointerDown('horizontal', $event)"
    >
      <div
        v-show="horizontalThumb.visible"
        class="pt-scroll-thumb pt-scroll-thumb-h"
        :style="{
          width: `${horizontalThumb.size}px`,
          transform: `translateX(${horizontalThumb.offset}px)`,
        }"
        @pointerdown.stop="onThumbPointerDown('horizontal', $event)"
      />
    </div>
    <div
      v-if="mode === 'overlay' && axis === 'both'"
      class="pt-scroll-corner"
    />
  </div>
</template>

<style scoped src="./table-scrollbars.css"></style>
