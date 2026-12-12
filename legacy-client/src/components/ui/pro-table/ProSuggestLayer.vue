<script setup lang="ts">
import { computed, h, nextTick, ref, watch, type FunctionalComponent } from 'vue';
import UiIcon from '../ui-icon/UiIcon.vue';
import { alignClass, cssWidth } from './cell';
import { highlightText, splitKeywords } from './highlight';
import { SG_HINT_H, SG_ROW_H, SG_STACKED_ROW_H, SG_TH_H, SUGGEST_LAYER_ID } from './suggest-geometry';
import type { ProSuggest, ProSuggestColumn } from './types';

defineOptions({ name: 'ProSuggestLayer' });

// 候选下拉层（ProTable 的子组件，纯展示）：Teleport 到 body 的 fixed 层——坐标即视口坐标
//（left/top/width/maxHeight 由 use-suggest 算好传入），不受表格滚动容器的 overflow 裁剪与
// 高度钳制（少行宿主下被钳进表格盒里盖住锚行是旧架构的根因）。代价：fixed 层不在滚动内容里，
// 视口滚动时由 use-suggest 的 onViewportScroll 直接关闭（输入文本保留，再打字即重开）。
// 键盘与选中决策在上层：悬停/点选只外抛 hover/pick，mousedown.prevent 保住输入框焦点
//（否则先触发 blur 退出编辑）。ARIA combobox 模式：role=listbox + option，输入框侧经
// aria-owns/aria-activedescendant 联动高亮（id 单例——同一时刻至多一层）
const props = defineProps<{
  // 当前激活列的候选配置（表格形式 columns / 列表形式 render / 空文案）
  suggest: ProSuggest | null;
  items: unknown[];
  highlight: number;
  // 命中高亮分词用（结果到达时随 items 更新）
  keyword: string;
  loading: boolean;
  posStyle: Record<string, string>;
  // 结果超过渲染上限被截断（use-suggest 已截断 sgItems，尾部提示行据此显示）
  truncated: boolean;
}>();

const emit = defineEmits<{
  hover: [index: number];
  pick: [index: number];
}>();

const rootEl = ref<HTMLElement | null>(null);

// ---------------- 视图构建 ----------------

// 命中高亮的分词：同一关键词全表只分一次（此前每个文本列 × 每行各分一次，7 列 × 20 行 ≈ 140
// 次）；SuggestItemView 在父渲染 effect 内执行，computed 缓存正确生效
const tokens = computed(() => splitKeywords(props.keyword));

// 候选单元格视图。表格形式：render 优先（消费方自理，不做高亮/title）；否则 key 直取纯文本并做
// 命中词高亮，列声明 secondary 时渲染主行 + 副行的两行结构（副行为空则退回单行）。列表形式走
// suggest.render。运行时声明 props：函数式组件不声明则全部按 attrs 落到根节点（item/column 会被
// 序列化成 DOM 属性）。列表形式的回落读外层 props.suggest——函数式组件无自身渲染 effect，
// 重渲染依赖父组件渲染 effect 重新执行本函数（外层 props 变化 → 父 re-render → 此处读到最新值），
// 勿改为脱离父作用域的独立组件
const SuggestItemView: FunctionalComponent<{
  item: unknown;
  column?: ProSuggestColumn;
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
function sgCellTitle(col: ProSuggestColumn, item: unknown): string | undefined {
  if (col.render) return undefined;
  const main = String((item as Record<string, unknown>)[col.key] ?? '');
  const sub = col.secondary?.(item) ?? '';
  const text = sub ? `${main}\n${sub}` : main;
  return text || undefined;
}

// 骨架条宽（加载态占位行）：定宽列统一 72%，自适应主列两行错落（62%/86%）——形状示意
// "结果正在来"，不追求逐列仿真
function skelBarWidth(col: ProSuggestColumn, row: number): string {
  if (col.width) return '72%';
  return row === 1 ? '86%' : '58%';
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
       钳回「少行只容一条缝」）；--pt-* 变量断链由样式区自声明兜底（pitfalls ㉛ 先例） -->
  <Teleport to="body">
    <div
      :id="SUGGEST_LAYER_ID"
      ref="rootEl"
      class="pt-suggest"
      :class="{ 'has-thead': !!suggest?.columns }"
      :style="[posStyle, { '--pt-sg-th-h': `${SG_TH_H}px`, '--pt-sg-row-h': `${SG_ROW_H}px`, '--pt-sg-stack-h': `${SG_STACKED_ROW_H}px`, '--pt-sg-hint-h': `${SG_HINT_H}px` }]"
      role="listbox"
      @mousedown.prevent
    >
      <!-- 空态（弹层级规格，2026-10-05）：与面级空态（.pt-empty）同语言的缩小版——图标 +
           主次双行居中；主行 = emptyText 单句，次行 = 键盘流教学（无匹配时回车转普通跳格
           是状态机固定行为，全 suggest 通用）。类名 .pt-suggest-hint 沿用（e2e 契约） -->
      <div
        v-if="!loading && !items.length"
        class="pt-suggest-hint"
      >
        <ui-icon
          name="inbox"
          :size="16"
        />
        <span class="hint-main">{{ suggest?.emptyText ?? '无匹配' }}</span>
        <span class="hint-sub">回车跳下一格</span>
      </div>
      <!-- 表格形式：表头 + 列对齐的 mini 表格（列由 suggest.columns 定义）；加载态 = 真表头 +
           2 条骨架占位行（shimmer 微光扫过，形状即语言——与结果行同形，到达逐行替换零跳动） -->
      <table
        v-else-if="suggest?.columns"
        class="pt-suggest-table"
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
          <template v-if="loading && !items.length">
            <tr
              v-for="i in 2"
              :key="`skel-${i}`"
              class="is-skel"
              aria-hidden="true"
            >
              <td
                v-for="c in suggest.columns"
                :key="c.key"
                :class="alignClass(c.align)"
              >
                <span
                  class="pt-sg-skel"
                  :style="{ width: skelBarWidth(c, i) }"
                />
              </td>
            </tr>
          </template>
          <tr
            v-for="(item, i) in items"
            :id="`pt-suggest-opt-${i}`"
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
      <!-- 列表形式：无 columns 时的简单行；加载态同款骨架（2 条错落宽度的占位行） -->
      <template v-else>
        <template v-if="loading && !items.length">
          <div
            v-for="i in 2"
            :key="`skel-${i}`"
            class="pt-suggest-item is-skel"
            aria-hidden="true"
          >
            <span
              class="pt-sg-skel"
              :style="{ width: i === 1 ? '62%' : '44%' }"
            />
          </div>
        </template>
        <div
          v-for="(item, i) in items"
          :id="`pt-suggest-opt-${i}`"
          :key="suggest?.itemKey ? suggest.itemKey(item) : i"
          class="pt-suggest-item"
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
      <div
        v-if="truncated"
        class="pt-suggest-cap"
        aria-hidden="true"
      >
        已显示前 {{ items.length }} 条，继续输入缩小范围
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
/* 候选下拉：Teleport 到 body 的 fixed 层（位置由 use-suggest 按锚格算成视口坐标）。
   不受 wrap 的 overflow 裁剪与高度钳制。token 直引 :root 全局源（styles/css-vars.ts
   注入——沿 DOM 树继承，teleport 出 .pt-root 子树也不断链，坑 ㉛ 的根治位），
   与主表格同值同源 */
.pt-suggest {
  position: fixed;
  /* body 层级：与 naive 弹层同档（序号列配置面板的 n-popover 同层），压过表格与结算卡；
     naive 的 message/toast 按实例递增落在其上，不打架 */
  z-index: 2000;
  --pt-border: var(--tbl-border);
  --pt-primary: var(--bp-primary);
  --pt-highlight-bg: var(--bp-primary-bg);
  --pt-th-bg: var(--tbl-header-bg);
  --pt-text: var(--bp-text-body);
  --pt-text-weak: var(--bp-text-weak);
  --pt-hairline: var(--bp-line-weak);
  --pt-scroll-thumb: rgba(0, 0, 0, 0.25);
  --pt-scroll-thumb-hover: rgba(0, 0, 0, 0.4);
  overflow-y: auto;
  background: var(--bp-surface);
  border: 1px solid var(--pt-border);
  /* 2026-10-05 对齐表格家族刻度：圆角归 md 8px 档（岛/弹层同阶，旧值 4 是阶梯定稿前
     遗留）；阴影归 token 浮层档 --bp-shadow-overlay（旧值硬编码且偏重，绕过了影级单源） */
  border-radius: var(--bp-radius-md);
  box-shadow: var(--bp-shadow-overlay);
  /* 字号对齐主表正文（base 14）：候选含决策数字且与主表同视野叠加，可读性与阅读节奏一致优先于密度
     ——层级已由边框/阴影/表头底色表达，不靠字号再表达一遍 */
  font-size: var(--bp-text-base);
  color: var(--pt-text);
}

/* 表格形态：滚动容器零纵向 padding——sticky 表头（top:0 参照滚动视口边框盒）下，容器的
   padding 顶带就是"天窗"，列表滚动时行从表头上方缝里穿出；scroll-padding-top 让
   scrollIntoView（↑↓ 高亮滚入）避让吸顶表头——高亮行不再被盖 */
.pt-suggest.has-thead {
  padding: 0;
  scroll-padding-top: var(--pt-sg-th-h);
}

/* 列表形式无 sticky 表头，padding 无天窗风险，保留上下呼吸感 */
.pt-suggest:not(.has-thead) {
  padding: 4px 0;
}

/* 滚动条与主表格同配方（8px 细条圆角、hover 显色、透明轨道；下拉仅纵向滚动故只声明 width）。
   thumb 色走 --pt-scroll-thumb token；@supports 降级同主表——防 Chrome 121+ 标准属性
   禁用 webkit 伪元素样式 */
.pt-suggest::-webkit-scrollbar {
  width: 8px;
}

.pt-suggest::-webkit-scrollbar-thumb {
  /* 拇指圆头 = 宽度之半的几何值，恰与 xs 档同值——归源 token */
  border-radius: var(--bp-radius-xs);
  background: var(--pt-scroll-thumb);
}

.pt-suggest::-webkit-scrollbar-thumb:hover {
  background: var(--pt-scroll-thumb-hover);
}

.pt-suggest::-webkit-scrollbar-corner {
  background: transparent;
}

@supports not selector(::-webkit-scrollbar) {
  .pt-suggest {
    scrollbar-width: thin;
    scrollbar-color: rgba(0, 0, 0, 0.25) transparent;
  }
}

/* 渲染上限提示行（use-suggest 截断 sgItems 至 SG_MAX_ITEMS 条） */
.pt-suggest-cap {
  padding: 6px 12px;
  color: var(--pt-text-weak);
  border-top: 1px solid var(--pt-border);
  background: var(--bp-surface);
}

.pt-suggest-item {
  /* 横距与表格形态格距、主表 entry 格距同源 8px（2026-10-05 统一，旧值 12 是层内两形态
     互不一致的遗留） */
  padding: 0 8px;
  height: var(--pt-sg-row-h);
  line-height: var(--pt-sg-row-h);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}

/* 表格形式的下拉：列对齐依赖真实表格；表头在列表内吸顶，行整行高亮 */
/* separate + 零间距：sticky 表头在 collapse 下会丢边框（主表同款教训） */
.pt-suggest-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
  font-variant-numeric: tabular-nums;
}

/* 表头样式与主表统一（--pt-th-bg/字重/文字色 token 同源）；显式高度 = SG_TH_H 单源
   （--pt-sg-th-h 由根内联绑定，suggest-geometry 高度估算同源） */
.pt-suggest-table th {
  position: sticky;
  top: 0;
  z-index: 1;
  height: var(--pt-sg-th-h);
  padding: 0 8px;
  background: var(--pt-th-bg);
  font-weight: 500;
  color: var(--pt-text);
  text-align: left;
  white-space: nowrap;
  border-bottom: 1px solid var(--pt-border);
}

.pt-suggest-table td {
  height: var(--pt-sg-row-h);
  padding: 0 8px;
  vertical-align: middle;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  /* 行 hairline（2026-10-05 用户指认缺行线）：表格形态是"表"——与 display 主表同构的
     多列扫描阅读，行线锚定行追踪（52px 两行主列尤其需要）；简单列表是"菜单"不画。
     border-box 下 1px 计入 34/52 行高，高度预算零变化；末行归零（容器框收尾，
     naive cM('last-row') 同款 + 主表同规则） */
  border-bottom: 1px solid var(--pt-hairline);
}

.pt-suggest-table tbody tr:last-child td {
  border-bottom: none;
}

/* 两行主列（列声明 secondary）：高度走 --pt-sg-stack-h（SG_STACKED_ROW_H 单源）。两行同为
   14px 主文字色常规字重（规格平权展示——规格是区分性主键，不是名称的注释）。td 的
   text-overflow 只管自身行内内容，块级子行要各自省略——两行互不影响、超长各截各的。内部节点
   由函数式组件 SuggestItemView 渲染，拿不到 scoped 属性，经 :deep 从 td 向下选 */
.pt-suggest-table td.is-stacked {
  height: var(--pt-sg-stack-h);
}

.pt-suggest-table td :deep(.sg-main),
.pt-suggest-table td :deep(.sg-sub) {
  display: block;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pt-suggest-table td :deep(.sg-main) {
  line-height: 22px;
}

.pt-suggest-table td :deep(.sg-sub) {
  line-height: 20px;
}

/* 命中词：主色加粗、不铺底色（与整行高亮底叠加仍清晰） */
.pt-suggest-table td :deep(.sg-hl) {
  color: var(--pt-primary);
  font-weight: 600;
}

.pt-suggest-table tbody tr {
  cursor: pointer;
}

.pt-suggest-table tbody tr.is-highlight {
  background: var(--pt-highlight-bg);
  color: var(--bp-text-strong);
}

/* 高亮行的左缘主色竖条：画在首格 inset 上（不占布局）——键盘流里「回车会选中哪条」的确认感，
   浅蓝底 + 竖条 + 文字加深一档（黑度，不与 .sg-hl 主色命中高亮冲突） */
.pt-suggest-table tbody tr.is-highlight td:first-child {
  box-shadow: inset 3px 0 0 var(--pt-primary);
}

/* 列表形式（无 columns）的高亮：与表格形式同款增强 */
.pt-suggest-item.is-highlight {
  background: var(--pt-highlight-bg);
  color: var(--bp-text-strong);
  box-shadow: inset 3px 0 0 var(--pt-primary);
}

/* 候选下拉的列对齐 class（主表的 .ta-* 挂在 .pt-table 子树，下拉在本组件内） */
.pt-suggest .ta-center {
  text-align: center;
}

.pt-suggest .ta-right {
  text-align: right;
}

/* 空态（弹层级规格，2026-10-05）：与面级空态（.pt-empty）同语言的缩小版——图标 +
   主次双行双向居中；高度预算 SG_HINT_H（--pt-sg-hint-h 单源，骨架加载态同高，两态互切
   零跳动）；主行 = emptyText 单句、次行 = 键盘流教学 */
.pt-suggest-hint {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: var(--pt-sg-hint-h, 102px);
  padding: 0 12px;
  text-align: center;
  color: var(--pt-text-weak);
}

.pt-suggest-hint .hint-main {
  font-size: var(--bp-text-sm);
}

.pt-suggest-hint .hint-sub {
  font-size: var(--bp-text-xs);
  color: color-mix(in srgb, var(--pt-text-weak) 72%, transparent);
}

/* 骨架条（加载态，2026-10-05 弹层级规格）：与结果行同形的占位条 + shimmer 微光扫过
  （GitHub/Linear 搜索下拉通行语言），结果到达逐行替换；底色 muted 档、扫光极淡 */
.pt-sg-skel {
  display: inline-block;
  height: 12px;
  /* 骨架条圆头 = 高度之半的几何值，恰与 md 档同值——归源 token */
  border-radius: var(--bp-radius-md);
  background: var(--bp-surface-muted);
  position: relative;
  overflow: hidden;
  vertical-align: middle;
}

.pt-sg-skel::after {
  content: '';
  position: absolute;
  inset: 0;
  transform: translateX(-100%);
  background: linear-gradient(90deg, transparent, rgba(0, 0, 0, 0.06), transparent);
  animation: sg-shimmer 1.4s ease-in-out infinite;
}

.pt-suggest-item.is-skel {
  cursor: default;
}
</style>
