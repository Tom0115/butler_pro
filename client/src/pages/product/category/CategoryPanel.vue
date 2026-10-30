<script setup lang="ts">
import { NButton } from 'naive-ui';
import { useCategoryActions, type CategorySavePayload } from './use-category-actions';
import { usePanelLayout } from './use-panel-layout';
import {
  ALL_CATEGORY,
  flattenCategoryIds,
  parentCandidates,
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

const { treeData, save, saving, sort, remove } = useCategoryActions();
const tree = computed(() => treeData.value?.list ?? []);
const treeOptions = computed(() => toCategoryTreeOptions(tree.value));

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
const parentOptions = computed(() => parentCandidates(tree.value, editing.value?.id ?? null));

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
            @select="onSelect"
            @create="openCreate"
            @edit="openEdit"
            @remove="handleRemove"
            @sort="handleSort"
          />
        </div>

        <div class="flex flex-none items-center justify-between border-t border-line-weak px-3 py-1.5 text-xs text-faint">
          <span>{{ tree.length }} 个分类</span>
          <span>拖右缘调宽</span>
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
