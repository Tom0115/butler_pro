<script setup lang="ts">
import { computed, h, nextTick, ref, watch, type FunctionalComponent } from 'vue';
import { alignClass, cssWidth } from './cell';
import { highlightText, splitKeywords } from './highlight';
import { SG_ROW_H, SG_STACKED_ROW_H, SG_TH_H } from './suggest-geometry';
import type { EntrySuggest, EntrySuggestColumn } from './types';

defineOptions({ name: 'EntrySuggestLayer' });

// 候选下拉层（EntryTable 的子组件，纯展示）：Teleport 到 body 的 fixed 层——坐标即视口坐标
// （left/top/width/maxHeight 由 useSuggest 算好传入），不受表格滚动容器的 overflow 裁剪与高度
// 钳制（少行宿主下被钳进表格盒里盖住锚行是旧架构的根因）。代价：fixed 层不在滚动内容里，滚动时
// 由 useSuggest 的 onViewportScroll 驱动退场（hidden prop），滚动停止后重定位复现。
// 键盘与选中决策在上层：悬停/点选只外抛 hover/pick，mousedown.prevent 保住输入框焦点（否则先触发 blur 退出编辑）
const props = defineProps<{
  // 当前激活列的候选配置（表格形式 columns / 列表形式 render / 空文案）
  suggest: EntrySuggest | null;
  items: unknown[];
  highlight: number;
  // 命中高亮分词用（结果到达时随 items 更新）
  keyword: string;
  loading: boolean;
  posStyle: Record<string, string>;
  // 结果超过渲染上限被截断（use-suggest 已截断 sgItems，尾部提示行据此显示）
  truncated: boolean;
  // 滚动退场中（视口滚动即隐藏，停止后复现；候选/高亮状态保留）
  hidden: boolean;
}>();

const emit = defineEmits<{
  hover: [index: number];
  pick: [index: number];
}>();

const rootEl = ref<HTMLElement | null>(null);

// ---------------- 视图构建 ----------------

// 命中高亮的分词：同一关键词全表只分一次（此前每个文本列 × 每行各分一次，7 列 × 20 行 ≈ 140 次）；
// SuggestItemView 在父渲染 effect 内执行，computed 缓存正确生效
const tokens = computed(() => splitKeywords(props.keyword));

// 候选单元格视图。表格形式：render 优先（消费方自理，不做高亮/title）；否则 key 直取纯文本并做命中词高亮，
// 列声明 secondary 时渲染主行 + 副行的两行结构（副行为空则退回单行）。列表形式走 suggest.render。
// 运行时声明 props：函数式组件不声明则全部按 attrs 落到根节点（item/column 会被序列化成 DOM 属性）。
// 列表形式的回落读外层 props.suggest——函数式组件无自身渲染 effect，重渲染依赖父组件渲染 effect
// 重新执行本函数（外层 props 变化 → 父 re-render → 此处读到最新值），勿改为脱离父作用域的独立组件
const SuggestItemView: FunctionalComponent<{
  item: unknown;
  column?: EntrySuggestColumn;
}> = (p) => {
  if (p.column) {
    if (p.column.render) return p.column.render(p.item);
    const main = String((p.item as Record<string, unknown>)[p.column.key] ?? '');
    const sub = p.column.secondary?.(p.item) ?? '';
    if (!sub) return highlightText(main, tokens.value);
    return h('span', { class: 'sg-stack' }, [
      h('span', { class: 'sg-main' }, highlightText(main, tokens.value)),
      h('span', { class: 'sg-sub' }, highlightText(sub, tokens.value)),
    ]);
  }
  return props.suggest?.render ? props.suggest.render(p.item) : String(p.item);
};
SuggestItemView.props = ['item', 'column'];

// 纯文本列（key 直取）的 td 原生 title 兜底全文，两行主列把主/副行都带上；render 列由消费方自理
function sgCellTitle(col: EntrySuggestColumn, item: unknown): string | undefined {
  if (col.render) return undefined;
  const main = String((item as Record<string, unknown>)[col.key] ?? '');
  const sub = col.secondary?.(item) ?? '';
  const text = sub ? `${main}\n${sub}` : main;
  return text || undefined;
}

// ---------------- 行为 ----------------

// 高亮项随键盘滚入列表可视区
watch(
  () => props.highlight,
  () => {
    void nextTick(() => rootEl.value?.querySelector('.is-highlight')?.scrollIntoView({ block: 'nearest' }));
  },
);
</script>

<template>
  <!-- Teleport 到 body：fixed 视口坐标浮层必须脱离 wrap 的 overflow 裁剪链（否则又被表格盒子
       钳回「少行只容一条缝」）；--et-* 变量断链由样式区自声明兜底（pitfalls ㉛ 先例） -->
  <Teleport to="body">
    <div
      ref="rootEl"
      class="entry-suggest"
      :class="{ 'has-thead': !!suggest?.columns, 'is-hidden': hidden }"
      :style="[posStyle, { '--et-sg-th-h': `${SG_TH_H}px`, '--et-sg-row-h': `${SG_ROW_H}px`, '--et-sg-stack-h': `${SG_STACKED_ROW_H}px` }]"
      role="listbox"
      @mousedown.prevent
    >
      <div
        v-if="loading && !items.length"
        class="entry-suggest-hint is-loading"
      >
        搜索中…
      </div>
      <div
        v-else-if="!items.length"
        class="entry-suggest-hint"
      >
        {{ suggest?.emptyText ?? '无匹配，回车跳下一格' }}
      </div>
      <!-- 表格形式：表头 + 列对齐的 mini 表格（列由 suggest.columns 定义） -->
      <table
        v-else-if="suggest?.columns"
        class="entry-suggest-table"
      >
        <colgroup>
          <col
            v-for="c in suggest.columns"
            :key="c.key"
            :style="{ width: cssWidth(c.width) }"
          >
        </colgroup>
        <thead>
          <tr>
            <th
              v-for="c in suggest.columns"
              :key="c.key"
              :class="alignClass(c.align)"
              scope="col"
            >
              {{ c.title }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(item, i) in items"
            :key="suggest.itemKey ? suggest.itemKey(item) : i"
            :class="{ 'is-highlight': i === highlight }"
            role="option"
            :aria-selected="i === highlight"
            @mouseenter="emit('hover', i)"
            @click="emit('pick', i)"
          >
            <td
              v-for="c in suggest.columns"
              :key="c.key"
              :class="[alignClass(c.align), { 'is-stacked': !!c.secondary }]"
              :title="sgCellTitle(c, item)"
            >
              <suggest-item-view
                :item="item"
                :column="c"
              />
            </td>
          </tr>
        </tbody>
      </table>
      <!-- 列表形式：无 columns 时的简单行 -->
      <template v-else>
        <div
          v-for="(item, i) in items"
          :key="suggest?.itemKey ? suggest.itemKey(item) : i"
          class="entry-suggest-item"
          :class="{ 'is-highlight': i === highlight }"
          role="option"
          :aria-selected="i === highlight"
          @mouseenter="emit('hover', i)"
          @click="emit('pick', i)"
        >
          <suggest-item-view :item="item" />
        </div>
      </template>
      <!-- 渲染上限提示（use-suggest 截断时）：候选场景本质是搜索过滤，引导继续打字优于千行浏览 -->
      <div v-if="truncated" class="entry-suggest-cap" aria-hidden="true">
        已显示前 {{ items.length }} 条，继续输入缩小范围
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* 候选下拉：Teleport 到 body 的 fixed 层（位置由 useSuggest 按锚格算成视口坐标）。
   不受 wrap 的 overflow 裁剪与高度钳制——少行页面级宿主（POS）下旧架构会被钳进表格盒里盖住锚行。
   --et-* 变量在 body 下断链（teleport 出 .entry-table-root 子树，pitfalls ㉛），此处自声明
   （ColumnSettingsPanel 同款配方：主色/高亮浅蓝接全局 token，中性色与表格根同值；
   层内新增样式用到其他 --et-* 变量时须同步此处补齐） */
.entry-suggest {
  position: fixed;
  /* body 层级：与 naive 弹层同档（序号列配置面板的 n-popover 同层），压过表格与结算卡；
     naive 的 message/toast 按实例递增落在其上，不打架 */
  z-index: 2000;
  --et-border: #e8e8e8;
  --et-primary: var(--color-primary, #1677ff);
  --et-highlight-bg: var(--color-primary-bg, #e6f4ff);
  --et-th-bg: #fafafa;
  --et-text: rgba(0, 0, 0, 0.88);
  --et-text-weak: rgba(0, 0, 0, 0.45);
  --et-scroll-thumb: rgba(0, 0, 0, 0.18);
  --et-scroll-thumb-hover: rgba(0, 0, 0, 0.32);
  overflow-y: auto;
  background: #fff;
  border: 1px solid var(--et-border);
  border-radius: 4px;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.12);
  /* 字号 14 对齐主表正文（2026-09-22 校准，原 13）：候选含决策数字且与主表同视野叠加，
     可读性与阅读节奏一致优先于密度——层级已由边框/阴影/表头底色表达，不靠字号再表达一遍 */
  font-size: 14px;
  color: var(--et-text);
  /* 滚动退场的进场过渡：隐藏瞬时生效（滚动中不残留旧影），复现时 0→1 淡入 */
  transition: opacity 0.12s ease;
}

/* 滚动退场（useSuggest 的 onViewportScroll 驱动）：visibility 同步斩断渲染与交互；
   移除本类时 opacity 0→1 走上面的过渡淡入。候选/高亮/在途状态全部保留，只是不可见 */
.entry-suggest.is-hidden {
  opacity: 0;
  visibility: hidden;
}

/* 表格形态：滚动容器零纵向 padding——sticky 表头（top:0 参照滚动视口边框盒）下，容器的
   padding 顶带就是"天窗"，列表滚动时行从表头上方缝里穿出（2026-09-22 修复，主表同款纪律）；
   scroll-padding-top 让 scrollIntoView（↑↓ 高亮滚入）避让吸顶表头——高亮行不再被盖 */
.entry-suggest.has-thead {
  padding: 0;
  scroll-padding-top: var(--et-sg-th-h);
}

/* 列表形式无 sticky 表头，padding 无天窗风险，保留上下呼吸感 */
.entry-suggest:not(.has-thead) {
  padding: 4px 0;
}

/* 滚动条与主表格同配方（8px 细条圆角、hover 显色、透明轨道；下拉仅纵向滚动故只声明 width）。
   thumb 色走 --et-scroll-thumb token（.entry-table-root 声明，两处单源经 DOM 继承到达）；
   @supports 降级同主表——防 Chrome 121+ 标准属性禁用 webkit 伪元素样式 */
.entry-suggest::-webkit-scrollbar {
  width: 8px;
}

.entry-suggest::-webkit-scrollbar-thumb {
  border-radius: 4px;
  background: var(--et-scroll-thumb);
}

.entry-suggest::-webkit-scrollbar-thumb:hover {
  background: var(--et-scroll-thumb-hover);
}

.entry-suggest::-webkit-scrollbar-corner {
  background: transparent;
}

@supports not selector(::-webkit-scrollbar) {
  .entry-suggest {
    scrollbar-width: thin;
    scrollbar-color: rgba(0, 0, 0, 0.25) transparent;
  }
}

/* 渲染上限提示行（use-suggest 截断 sgItems 至 SG_MAX_ITEMS 条） */
.entry-suggest-cap {
  padding: 6px 12px;
  color: var(--et-text-weak);
  border-top: 1px solid var(--et-border);
  background: #fff;
}

.entry-suggest-item {
  padding: 0 12px;
  height: var(--et-sg-row-h);
  line-height: var(--et-sg-row-h);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

/* 表格形式的下拉：列对齐依赖真实表格；表头在列表内吸顶，行整行高亮 */
/* separate + 零间距：sticky 表头在 collapse 下会丢边框（主表同款教训） */
.entry-suggest-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  font-variant-numeric: tabular-nums;
}

/* 表头样式与主表统一（--et-th-bg/字重/文字色 token 同源）；显式高度 = SG_TH_H 单源
   （--et-sg-th-h 由根内联绑定，suggest-geometry 高度估算同源）；底线给行滚入表头下方时
   干净的分隔（此前根本没写，行滚到表头底下糊成一片） */
.entry-suggest-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  height: var(--et-sg-th-h);
  padding: 0 8px;
  background: var(--et-th-bg);
  font-weight: 500;
  color: var(--et-text);
  text-align: left;
  white-space: nowrap;
  border-bottom: 1px solid var(--et-border);
}

.entry-suggest-table td {
  height: var(--et-sg-row-h);
  padding: 0 8px;
  vertical-align: middle;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 两行主列（列声明 secondary）：高度走 --et-sg-stack-h（SG_STACKED_ROW_H 单源），主行 22 +
   副行 20 = 42px、余量由 td 的 vertical-align: middle 居中。两行同为 14px 主文字色常规字重
   （规格平权展示——规格是区分性主键，不是名称的注释）。td 的 text-overflow 只管自身行内内容，
   块级子行要各自省略——两行互不影响、超长各截各的。内部节点由函数式组件 SuggestItemView
   渲染，拿不到 scoped 属性，经 :deep 从 td 向下选 */
.entry-suggest-table td.is-stacked {
  height: var(--et-sg-stack-h);
}

.entry-suggest-table td :deep(.sg-main),
.entry-suggest-table td :deep(.sg-sub) {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.entry-suggest-table td :deep(.sg-main) {
  line-height: 22px;
}

.entry-suggest-table td :deep(.sg-sub) {
  line-height: 20px;
}

/* 命中词：主色加粗、不铺底色（与整行高亮底叠加仍清晰） */
.entry-suggest-table td :deep(.sg-hl) {
  color: var(--et-primary);
  font-weight: 600;
}

.entry-suggest-table tbody tr {
  cursor: pointer;
}

.entry-suggest-table tbody tr.is-highlight {
  background: var(--et-highlight-bg);
  color: #000;
}

/* 高亮行的左缘主色竖条：画在首格 inset 上（不占布局；tr 自身的 box-shadow 在 collapsed
   边框下渲染不可靠）——键盘流里「回车会选中哪条」的确认感，浅蓝底 + 竖条 + 文字加深一档
   （黑度，不与 .sg-hl 主色命中高亮冲突） */
.entry-suggest-table tbody tr.is-highlight td:first-child {
  box-shadow: inset 3px 0 0 var(--et-primary);
}

/* 列表形式（无 columns）的高亮：与表格形式同款增强 */
.entry-suggest-item.is-highlight {
  background: var(--et-highlight-bg);
  color: #000;
  box-shadow: inset 3px 0 0 var(--et-primary);
}

/* 候选下拉的列对齐 class（主表的 .ta-* 挂在 .entry-table 子树，下拉在本组件内） */
.entry-suggest .ta-center {
  text-align: center;
}

.entry-suggest .ta-right {
  text-align: right;
}

/* 搜索中/无匹配提示：预留 68px（≈ 表头 + 1 行候选）并垂直居中——结果到达时的高度跳动
   从 34→结果高 收敛为 68→结果高；文案同时承担键盘流教学（回车跳下一格） */
.entry-suggest-hint {
  display: flex;
  align-items: center;
  min-height: 68px;
  padding: 6px 12px;
  color: var(--et-text-weak);
}

/* 加载 spinner：12px 主色顶弧旋转（纯 CSS，无依赖） */
.entry-suggest-hint.is-loading::before {
  content: '';
  flex: none;
  width: 12px;
  height: 12px;
  margin-right: 8px;
  border: 2px solid var(--et-border);
  border-top-color: var(--et-primary);
  border-radius: 50%;
  animation: entry-suggest-spin 0.8s linear infinite;
}

@keyframes entry-suggest-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
