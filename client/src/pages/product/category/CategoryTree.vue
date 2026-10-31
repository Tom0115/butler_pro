<script setup lang="ts">
import { NButton, NPopconfirm, NScrollbar, NTree, type TreeOption } from 'naive-ui';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import {
  ALL_CATEGORY,
  UNCATEGORIZED,
  canHaveChildren,
  type CategoryTreeOption,
} from './category-tree-options';
defineOptions({ name: 'CategoryTree' });

const props = defineProps<{
  /** naive 树选项（含虚拟"全部/未分类"根，见 category-tree-options.ts） */
  options: CategoryTreeOption[];
  /** 选中的分类 id（0 = 全部；-1 = 未分类） */
  selected: number;
  /** 编辑态：行尾显示增/改/删操作与拖拽排序（权限由容器判定后下传） */
  editable: boolean;
  /** 搜索过滤关键字（NTree 内建 pattern） */
  pattern?: string;
  /** 删除确认里的补充信息（子分类数/商品数），按分类 id 索引；容器负责准备 */
  deleteHints?: Record<number, string>;
}>();

const emit = defineEmits<{
  select: [id: number];
  /** 新建分类：parentId = null 表示新建一级分类 */
  create: [parentId: number | null];
  /** 编辑分类：version 是乐观锁令牌，弹窗必须原样回传（否则服务端判"已被他人修改"） */
  edit: [
    node: {
      id: number;
      parentId: number | null;
      name: string;
      sortOrder: number;
      version: number;
    },
  ];
  /** 删除分类：version 是乐观锁令牌，服务端据此判断"你删的还是你看到的那一行" */
  remove: [id: number, version: number];
  /** 删除确认弹出时请求补充信息（商品数要现查，容器知道去哪查） */
  deleteStats: [id: number];
  /** 同级拖拽排序：parentId 下按新顺序的全量 id */
  sort: [parentId: number | null, ids: number[]];
}>();

// 滑块常显的前提是 naive 完成过一次尺寸测量（sync），而 sync 只由 scroll/resize 触发；
// 初始挂载时两者都不发生会导致滑块迟迟不渲染。挂载与树数据变化后轻推 ±1px 迫使 sync 跑一次
const scrollbarRef = ref<{ $el?: HTMLElement } | null>(null);
function nudgeScrollbar() {
  void nextTick(() => {
    const container = scrollbarRef.value?.$el?.querySelector?.('.n-scrollbar-container');
    if (!container) return;
    container.scrollTop += 1;
    container.scrollTop -= 1;
    container.scrollLeft += 1;
    container.scrollLeft -= 1;
  });
}
onMounted(nudgeScrollbar);
watch(() => props.options, nudgeScrollbar);


const isVirtualKey = (key: TreeOption['key']) =>
  key === ALL_CATEGORY || key === UNCATEGORIZED;

function onSelect(keys: Array<string | number>) {
  if (!keys.length) return;
  emit('select', keys[0] as number);
}

// ---- 同级内拖拽排序：仅允许同层前后插入，不支持跨层级移动（层级调整走编辑弹窗） ----
const parentMap = computed(() => {
  const m = new Map<number, number | null>();
  const walk = (list: CategoryTreeOption[]) => {
    for (const o of list) {
      m.set(o.key as number, o.parentId);
      if (o.children) walk(o.children as CategoryTreeOption[]);
    }
  };
  walk(props.options);
  return m;
});
const siblingGroups = computed(() => {
  const m = new Map<number | null, number[]>();
  const walk = (list: CategoryTreeOption[]) => {
    for (const o of list) {
      // 虚拟节点（全部/未分类）不参与排序，同级分组只收真实分类
      if (!isVirtualKey(o.key)) {
        const arr = m.get(o.parentId) ?? [];
        arr.push(o.key as number);
        m.set(o.parentId, arr);
      }
      if (o.children) walk(o.children as CategoryTreeOption[]);
    }
  };
  walk(props.options);
  return m;
});
const parentIdOf = (key: TreeOption['key']) => parentMap.value.get(key as number) ?? null;

// naive 的 allow-drop 拿不到 dragNode：这里只做"目标非虚拟节点 + 不允许插入到节点内部"，
// 同层校验在 handleDrop 里做（不同层直接忽略本次拖放）
function allowDrop({
  dropPosition,
  node,
}: {
  dropPosition: 'before' | 'inside' | 'after';
  node: TreeOption;
}) {
  if (dropPosition === 'inside') return false;
  return !isVirtualKey(node.key);
}

function handleDrop({
  dragNode,
  node,
  dropPosition,
}: {
  dragNode: TreeOption;
  node: TreeOption;
  dropPosition: 'before' | 'inside' | 'after';
}) {
  const dragParent = parentIdOf(dragNode.key);
  const targetParent = parentIdOf(node.key);
  const sameParent =
    (dragParent ?? null) === (targetParent ?? null) &&
    !isVirtualKey(dragNode.key) &&
    !isVirtualKey(node.key);
  if (!sameParent) return; // 非同层拖放：忽略
  const parentId = targetParent ?? null;
  const order = [...(siblingGroups.value.get(parentId) ?? [])];
  const from = order.indexOf(dragNode.key as number);
  let to = order.indexOf(node.key as number);
  if (from < 0 || to < 0) return;
  order.splice(from, 1);
  if (dropPosition === 'after') to = order.indexOf(node.key as number) + 1;
  else to = order.indexOf(node.key as number);
  order.splice(to, 0, dragNode.key as number);
  if (order.some((k, i) => k !== siblingGroups.value.get(parentId)?.[i])) {
    emit('sort', parentId, order);
  }
}

// 编辑态行尾操作：全部/任意真实分类（未满 5 级）→ 加子类；真实分类 → 编辑/删除。
// 按钮包 hidden group-hover:inline-flex（node-props 注入 group），悬停该行才显形。
function renderSuffix({ option }: { option: TreeOption }) {
  if (!props.editable) return null;
  const key = option.key as number;
  const n = option as CategoryTreeOption;
  const iconBtn = (
    icon: 'plus' | 'pencil',
    title: string,
    onClick: () => void,
    disabled = false,
  ) =>
    h(
      NButton,
      {
        text: true,
        size: 'tiny',
        title,
        disabled,
        onClick: (e: MouseEvent) => {
          e.stopPropagation();
          if (!disabled) onClick();
        },
      },
      () => h(UiIcon, { name: icon, size: 13 }),
    );
  const deletable = key !== ALL_CATEGORY && key !== UNCATEGORIZED;
  const openEditNode = () => {
    const node: {
      id: number;
      parentId: number | null;
      name: string;
      sortOrder: number;
      version: number;
    } = {
      id: key,
      parentId: n.parentId,
      name: option.label as string,
      sortOrder: n.sortOrder,
      version: n.version,
    };
    emit('edit', node);
  };
  // 面板只有 220px 起，行尾塞不下更多按钮；上移/下移落在面板 footer（选中后出现），
  // 拖拽之外仍有一条不依赖鼠标精度的排序通路
  const actions = [
    (key === ALL_CATEGORY || (deletable && canHaveChildren(n.depth))) &&
      iconBtn('plus', key === ALL_CATEGORY ? '新建一级分类' : '加子分类', () =>
        emit('create', key === ALL_CATEGORY ? null : key),
      ),
    deletable && iconBtn('pencil', '编辑', openEditNode),
    deletable &&
      h(
        NPopconfirm,
        {
          onPositiveClick: () => emit('remove', key, n.version),
          // 商品数要现查（分类树接口不带商品数），弹出时让容器去取；取回后文案由 prop 刷新
          onUpdateShow: (show: boolean) => {
            if (show) emit('deleteStats', key);
          },
        },
        {
          // 名字 + 子分类数 + 商品数：删除被拒的原因提前说清，别等点完才弹「还有子分类」
          default: () => {
            const hint = props.deleteHints?.[key];
            return h('div', { class: 'flex max-w-60 flex-col gap-1' }, [
              h('div', `确认删除「${String(option.label)}」？`),
              hint ? h('div', { class: 'text-xs text-faint' }, hint) : null,
            ]);
          },
          trigger: () =>
            h(
              NButton,
              {
                text: true,
                size: 'tiny',
                title: '删除',
                onClick: (e: MouseEvent) => e.stopPropagation(),
              },
              () => h(UiIcon, { name: 'trash', size: 13 }),
            ),
        },
      ),
  ].filter(Boolean);
  return h(
    'span',
    { class: 'hidden group-hover:inline-flex items-center gap-1' },
    actions as never[],
  );
}
</script>

<template>
  <!-- NScrollbar 竖向滚动；trigger="none" = 滚动条常显（默认 hover 才显形）；
       flex 子项须 min-h-0，否则 flex 最小高度回到内容高度导致不收缩（pitfalls.md ㉖）；
       rail 外挂 -8 悬挂出面板贴列表区灰缝（2026-10-08 壳类统一外挂定稿） -->
  <n-scrollbar
    ref="scrollbarRef"
    class="min-h-0 flex-1"
    trigger="none"
    :vertical-rail-style="{ right: '-8px' }"
  >
    <!-- 选中/悬停高亮改画在 .n-tree-node 整行（含缩进）上，铺满面板宽度；
         naive 默认只画在内层 content 上，故内层置透明；naive 样式未分层，需 ! 压过。
         过滤态（pattern）禁拖：命中的是子集，拖拽重排读的是当前可见同级顺序，
         在"部分可见"的视图里改顺序会把未显示的同级挤到前面 -->
    <!-- key 按「是否处于过滤态」切换：naive 2.45.3 清空 pattern 时只还原 data，不还原被过滤改写的
         展开态（实测关闭搜索后树停在被过滤的子集上），重建实例是最省的复位方式 -->
    <n-tree
      :key="pattern ? 'filtered' : 'plain'"
      class="[&_.n-tree-node]:relative [&_.n-tree-node]:flex [&_.n-tree-node]:items-center [&_.n-tree-node]:pl-2 [&_.n-tree-node]:rounded-md [&_.n-tree-node]:min-h-[34px] [&_.n-tree-node--selected]:bg-primary-bg! [&_.n-tree-node--selected_.n-tree-node-content]:bg-transparent! [&_.n-tree-node--selected_.n-tree-node-content\_\_text]:text-primary! [&_.n-tree-node--selected_.n-tree-node-content\_\_text]:font-medium! [&_.n-tree-node:not(.n-tree-node--selected):hover]:bg-surface-muted! [&_.n-tree-node:hover_.n-tree-node-content]:bg-transparent! [&_.n-tree-node-content\_\_text]:min-w-0! [&_.n-tree-node-content\_\_text]:whitespace-nowrap! [&_.n-tree-node-content\_\_text]:overflow-hidden! [&_.n-tree-node-content\_\_text]:text-ellipsis!"
      :data="options"
      block-node
      :indent="12"
      default-expand-all
      :selected-keys="[selected]"
      :pattern="pattern || ''"
      :render-suffix="renderSuffix"
      :node-props="({ option }: { option: TreeOption }) => ({
        class: 'group',
        title: String(option.label),
      })"
      :draggable="editable && !pattern"
      :allow-drop="allowDrop"
      @drop="handleDrop"
      @update:selected-keys="onSelect"
    />
  </n-scrollbar>
</template>
