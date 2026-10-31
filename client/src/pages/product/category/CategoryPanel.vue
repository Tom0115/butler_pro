<script setup lang="ts">
import { NButton } from 'naive-ui';
import { useCategoryActions, type CategorySavePayload } from './use-category-actions';
import { usePanelLayout } from './use-panel-layout';
import {
  ALL_CATEGORY,
  flattenCategoryIds,
  toParentTreeOptions,
  toCategoryTreeOptions,
} from './category-tree-options';
import CategoryTree from './CategoryTree.vue';
import CategoryEditModal, { type CategoryEditing } from './CategoryEditModal.vue';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import SearchInput from '@/components/ui/SearchInput.vue';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess } from '@/api/toast';
defineOptions({ name: 'CategoryPanel' });

const props = defineProps<{
  /** 选中的分类 id（0 = 全部），与商品列表查询联动 */
  selected: number;
}>();
const emit = defineEmits<{ 'update:selected': [id: number] }>();

/**
 * 商品分类面板容器：布局（可收起/可拖宽，持久化）+ 查看/编辑模式 + 搜索开关 + 选中契约。
 * 服务端动作全部经 use-category-actions 发生；树渲染在 category-tree、表单在 category-edit-modal。
 */
const { has } = usePermission();
const canManage = has('product.manage');
const { collapsed, dragging, styleWidth, toggle, startResize } = usePanelLayout();

const mode = ref<'view' | 'edit'>('view');
const searchOpen = ref(false);
const searchText = ref('');
const editable = computed(() => canManage && mode.value === 'edit');

const { treeData, save, saving, sort, remove, productCounts, loadProductCount } =
  useCategoryActions();
const tree = computed(() => treeData.value?.list ?? []);
const treeOptions = computed(() => toCategoryTreeOptions(tree.value));

/** 子分类数（含更深层）：逐级向上给祖先累加，O(n × 深度) —— 比逐个算后代少一个量级 */
const descendantCounts = computed(() => {
  const parentOf = new Map<number, number | null>();
  for (const n of tree.value) parentOf.set(n.id, n.parentId);
  const counts = new Map<number, number>();
  for (const n of tree.value) {
    const seen = new Set<number>([n.id]);
    let p = n.parentId;
    while (p != null && !seen.has(p)) {
      seen.add(p);
      counts.set(p, (counts.get(p) ?? 0) + 1);
      p = parentOf.get(p) ?? null;
    }
  }
  return counts;
});

// 删除确认的补充信息：能删/不能删、为什么，点之前就说清（此前要等服务端拒绝才知道）
const deleteHints = computed<Record<number, string>>(() => {
  const hints: Record<number, string> = {};
  for (const n of tree.value) {
    const kids = descendantCounts.value.get(n.id) ?? 0;
    const count = productCounts.value.get(n.id);
    const parts = [kids > 0 ? `含 ${kids} 个子分类，要先删子分类` : '无子分类'];
    if (count == null) parts.push('正在统计商品数…');
    else if (count < 0) parts.push('商品数未知');
    else parts.push(count > 0 ? `含 ${count} 个商品，要先移走` : '无商品');
    hints[n.id] = parts.join(' · ');
  }
  return hints;
});

function handleDeleteStats(id: number) {
  void loadProductCount(id);
}

/** 上移/下移一位：排序契约要的是整组齐全序列，所以换位后仍整组提交 */
function handleMove(id: number, direction: -1 | 1) {
  const node = tree.value.find((n) => n.id === id);
  if (!node) return;
  const siblings = tree.value
    .filter((n) => n.parentId === node.parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
    .map((n) => n.id);
  const from = siblings.indexOf(id);
  const to = from + direction;
  if (from < 0 || to < 0 || to >= siblings.length) return;
  const ids = [...siblings];
  ids.splice(from, 1);
  ids.splice(to, 0, id);
  sort({ parentId: node.parentId, ids });
}

/**
 * footer 的上移/下移：只在选中真实分类 + 编辑态出现。面板最窄 220px，行尾放不下第五个图标
 * （垃圾桶会被右缘裁掉），所以排序的第二条通路挪到 footer，一次只作用于当前选中项。
 */
const moveState = computed(() => {
  if (!editable.value || props.selected <= ALL_CATEGORY) return null;
  const node = tree.value.find((n) => n.id === props.selected);
  if (!node) return null;
  const siblings = tree.value
    .filter((n) => n.parentId === node.parentId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const at = siblings.findIndex((n) => n.id === node.id);
  return { name: node.name, canUp: at > 0, canDown: at >= 0 && at < siblings.length - 1 };
});

function onSelect(id: number) {
  emit('update:selected', id);
}
// 删除/别处改动后若选中项已不存在，回落到"全部"，避免列表停在失效过滤条件上。
// 只校验真实分类 id：0（全部）与 -1（未分类）是前端虚拟哨兵、天然不在分类 id 集里，
// 原判据对它们同样成立——于是"筛选未分类"时任何一次分类写操作都会把筛选静默打回全部。
watch(tree, (list) => {
  if (props.selected <= ALL_CATEGORY) return;
  if (!flattenCategoryIds(list).includes(props.selected)) {
    emit('update:selected', ALL_CATEGORY);
  }
});

// ---------------- 编辑态（表单/增删改的用户反馈在容器，弹窗与树只抛意图） ----------------
const editing = ref<CategoryEditing>(null);

function openCreate(parentId: number | null) {
  editing.value = { id: 0, parentId, name: '' };
}
function openEdit(node: {
  id: number;
  parentId: number | null;
  name: string;
  sortOrder: number;
  version: number;
}) {
  editing.value = { ...node };
}

// 上级分类候选：排除自己与自己的全部子孙（防环）；层级是否到顶由树组件按深度控制
const parentOptions = computed(() => toParentTreeOptions(tree.value, editing.value?.id ?? null));

function handleConfirm(values: CategorySavePayload) {
  save(values, {
    onSuccess: () => {
      toastSuccess('保存成功');
      editing.value = null;
    },
  });
}
function handleRemove(id: number, version: number) {
  remove({ id, version }, {
    onSuccess: () => {
      toastSuccess('删除成功');
      if (props.selected === id) emit('update:selected', ALL_CATEGORY);
    },
  });
}
function handleSort(parentId: number | null, ids: number[]) {
  sort({ parentId, ids });
}
</script>

<template>
  <!-- 收起 = 完全隐藏（2026-10-13 用户定稿）：尺寸层宽度归零零布局占位，面板内容在
       overflow-hidden 定宽层里"帘式"收合；展开拉手贴最左缘悬浮（absolute 不占布局），
       展开后与原面板一致（树/搜索/拖宽/持久化）。拖拽中关闭过渡以免跟手延迟 -->
  <div
    class="relative h-full flex-none"
    :class="dragging ? 'select-none' : ''"
  >
    <div
      class="h-full overflow-hidden rounded-bl-inner-xl"
      :class="dragging ? '' : 'transition-[width] duration-200'"
      :style="{ width: collapsed ? '0px' : styleWidth }"
    >
      <div
        v-show="!collapsed"
        class="relative flex h-full flex-col border-r border-line-weak bg-surface"
        :style="{ width: styleWidth }"
      >
        <div class="flex flex-none items-center justify-between border-b border-line-weak px-3 py-2">
          <span class="text-sm font-medium text-strong">商品分类</span>
          <span class="inline-flex items-center gap-1">
            <n-button
              text
              size="tiny"
              class="h-6! w-6! rounded-md hover:bg-surface-muted!"
              :title="searchOpen ? '收起搜索' : '搜索分类'"
              @click="searchOpen = !searchOpen"
            >
              <ui-icon
                name="search"
                :size="14"
              />
            </n-button>
            <template v-if="canManage">
              <n-button
                v-if="mode === 'view'"
                text
                size="tiny"
                class="h-6! w-6! rounded-md hover:bg-surface-muted!"
                title="编辑分类"
                @click="mode = 'edit'"
              >
                <ui-icon
                  name="pencil"
                  :size="14"
                />
              </n-button>
              <n-button
                v-else
                text
                type="primary"
                size="tiny"
                class="h-6! w-6! rounded-md hover:bg-surface-muted!"
                @click="mode = 'view'"
              >
                完成
              </n-button>
            </template>
            <n-button
              text
              size="tiny"
              class="h-6! w-6! rounded-md hover:bg-surface-muted!"
              title="收起分类"
              @click="toggle"
            >
              <ui-icon
                name="chevron-left"
                :size="14"
              />
            </n-button>
          </span>
        </div>

        <div class="flex min-h-0 flex-1 flex-col px-2 py-2">
          <search-input
            v-if="searchOpen"
            v-model:value="searchText"
            :search-button="false"
            size="small"
            placeholder="名称关键字"
            class="mb-1.5 flex-none"
          />

          <category-tree
            :options="treeOptions"
            :selected="selected"
            :editable="editable"
            :pattern="searchOpen ? searchText : undefined"
            :delete-hints="deleteHints"
            @select="onSelect"
            @create="openCreate"
            @edit="openEdit"
            @remove="handleRemove"
            @delete-stats="handleDeleteStats"
            @sort="handleSort"
          />
        </div>

        <!-- footer：左边分类数；选中真实分类时右边换成上移/下移（拖拽之外的排序通路，
             触控板/远程桌面拖不准），否则仍提示拖边调宽 -->
        <div class="flex flex-none items-center justify-between gap-2 border-t border-line-weak px-2.5 py-1 text-xs text-faint">
          <span class="truncate">{{ tree.length }} 个分类</span>
          <div
            v-if="moveState"
            class="flex flex-none items-center gap-0.5"
          >
            <n-button
              text
              size="tiny"
              :title="`上移「${moveState.name}」`"
              :disabled="!moveState.canUp"
              @click="handleMove(selected, -1)"
            >
              <template #icon>
                <ui-icon
                  name="arrow-up"
                  :size="13"
                />
              </template>
            </n-button>
            <n-button
              text
              size="tiny"
              :title="`下移「${moveState.name}」`"
              :disabled="!moveState.canDown"
              @click="handleMove(selected, 1)"
            >
              <template #icon>
                <ui-icon
                  name="arrow-down"
                  :size="13"
                />
              </template>
            </n-button>
          </div>
          <span
            v-else
            class="flex-none"
          >拖右缘调宽</span>
        </div>

        <!-- 右边框拖拽手柄：骑在边框上（6px 宽），Pointer Capture 保证拖出手柄也不丢事件 -->
        <div
          class="absolute top-0 -right-[3px] h-full w-[6px] cursor-col-resize touch-none hover:bg-primary/15"
          :class="dragging ? 'bg-primary/25' : ''"
          @pointerdown="startResize"
        />
      </div>
    </div>

    <!-- 收起态：骑线圆钮（圆心压在面板/内容交界的边线上，translateX(-50%) 半出半入；
         内容区内边距 14px > 入浸半径 12px，表格零遮挡） -->
    <button
      v-if="collapsed"
      type="button"
      title="展开分类"
      class="absolute left-0 top-1/2 z-10 grid h-6 w-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-line bg-surface text-muted shadow-xs hover:border-primary hover:text-primary"
      @click="toggle"
    >
      <ui-icon
        name="chevron-right"
        :size="13"
      />
    </button>

    <category-edit-modal
      :editing="editing"
      :parent-options="parentOptions"
      :saving="saving"
      @confirm="handleConfirm"
      @cancel="editing = null"
    />
  </div>
</template>
