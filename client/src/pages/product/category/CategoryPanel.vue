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

// 删除/别处改动后若选中项已不存在，回落到"全部"，避免列表停在失效过滤条件上
watch(tree, (list) => {
  if (props.selected === ALL_CATEGORY) return;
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
// 行内启停（树 emit toggle）：复用保存通道带全量字段 + 翻转状态
function handleToggle(node: {
  id: number;
  parentId: number | null;
  name: string;
  sortOrder: number;
  status: 'enabled' | 'disabled';
}) {
  save(
    { ...node, status: node.status === 'disabled' ? 'enabled' : 'disabled' },
    { onSuccess: () => toastSuccess(node.status === 'disabled' ? '已启用' : '已停用') },
  );
}
function handleRemove(id: number) {
  remove(id, {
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
  <!-- 宽度走内联样式（可拖宽/收起持久化）；拖拽中关闭过渡以免跟手延迟。
       h-full 拉伸到内容行高：面板高度受限后树区 NScrollbar 才会出现竖向滚动条 -->
  <div
    class="relative flex h-full flex-none flex-col border-r border-[rgb(239,239,245)] bg-white"
    :class="[
      collapsed ? 'items-center py-[6px]' : 'p-[10px]',
      dragging ? 'select-none' : 'transition-[width] duration-200',
    ]"
    :style="{ width: styleWidth }"
  >
    <!-- 收起态：只剩展开按钮 -->
    <n-button v-if="collapsed" text size="tiny" title="展开分类" @click="toggle">
      <ui-icon name="chevron-right" :size="16" />
    </n-button>

    <template v-else>
      <div class="flex flex-none items-center justify-between pb-[8px]">
        <span class="text-[14px] font-medium text-black/88">商品分类</span>
        <span class="inline-flex items-center gap-[2px]">
          <n-button
            text
            size="tiny"
            :title="searchOpen ? '收起搜索' : '搜索分类'"
            @click="searchOpen = !searchOpen"
          >
            <ui-icon name="search" :size="14" />
          </n-button>
          <template v-if="canManage">
            <n-button
              v-if="mode === 'view'"
              text
              size="tiny"
              title="编辑分类"
              @click="mode = 'edit'"
            >
              <ui-icon name="pencil" :size="14" />
            </n-button>
            <n-button v-else text type="primary" size="tiny" @click="mode = 'view'">
              完成
            </n-button>
          </template>
          <n-button text size="tiny" title="收起分类" @click="toggle">
            <ui-icon name="chevron-left" :size="16" />
          </n-button>
        </span>
      </div>

      <search-input
        :search-button="false"
        v-if="searchOpen"
        v-model:value="searchText"
        size="small"
        placeholder="名称关键字"
        class="mb-[6px] flex-none"
      />

      <category-tree
        :options="treeOptions"
        :selected="selected"
        :editable="editable"
        :pattern="searchOpen ? searchText : undefined"
        @select="onSelect"
        @create="openCreate"
        @edit="openEdit"
        @toggle="handleToggle"
        @remove="handleRemove"
        @sort="handleSort"
      />

      <!-- 右边框拖拽手柄：骑在边框上（6px 宽），Pointer Capture 保证拖出手柄也不丢事件 -->
      <div
        class="absolute top-0 -right-[3px] h-full w-[6px] cursor-col-resize touch-none hover:bg-[#1677ff]/15"
        :class="dragging ? 'bg-[#1677ff]/25' : ''"
        @pointerdown="startResize"
      />
    </template>

    <category-edit-modal
      :editing="editing"
      :parent-options="parentOptions"
      :saving="saving"
      @confirm="handleConfirm"
      @cancel="editing = null"
    />
  </div>
</template>
