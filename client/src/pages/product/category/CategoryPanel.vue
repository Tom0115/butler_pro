<script setup lang="ts">
import { NButton } from 'naive-ui';
import { ERR } from '@butler/api-contracts';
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
import { dialog, toastSuccess, toastWarning } from '@/api/toast';
import { newSubmitIntent, type SubmitIntent } from '@/api/idempotency';
import type { RequestError } from '@/api/client';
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
const { collapsed, dragging, styleWidth, toggle, startResize } = usePanelLayout();

const mode = ref<'view' | 'edit'>('view');
const searchOpen = ref(false);
const searchText = ref('');
const editable = computed(() => mode.value === 'edit');

const { treeData, save, saving, sort, remove, loadNode } = useCategoryActions();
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
    hints[n.id] = kids > 0 ? `含 ${kids} 个子分类，要先删子分类` : '无子分类';
  }
  return hints;
});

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

// 一次「保存意图」= 一个幂等键：弹窗开着期间重试沿用同一个键（服务端只写一次），
// 成功或换单（重开弹窗）才换新键——每次请求都生成新键等于把重试变成新的一次提交
const saveIntent = ref<SubmitIntent | null>(null);

function openCreate(parentId: number | null) {
  editing.value = { id: 0, parentId, name: '' };
  saveIntent.value = newSubmitIntent(`category-create-${parentId ?? 'root'}`);
}
function openEdit(node: {
  id: number;
  parentId: number | null;
  name: string;
  sortOrder: number;
  version: number;
}) {
  editing.value = { ...node };
  // 换单必换键：同键换内容会被服务端判 content-changed 拒绝（坑 158）
  saveIntent.value = newSubmitIntent(`category-update-${node.id}`);
}

// 上级分类候选：排除自己与自己的全部子孙（防环）；层级是否到顶由树组件按深度控制
const parentOptions = computed(() => toParentTreeOptions(tree.value, editing.value?.id ?? null));

/**
 * 编辑走差量：只发与「打开弹窗那一刻」不同的字段（crud.md §12.1）。
 * 一个字段都没变就不发请求——服务端也会短路返回当前行，但没必要占一次幂等键。
 */
function handleConfirm(values: CategorySavePayload) {
  const base = editing.value;
  if (!base) return;
  const intent =
    saveIntent.value ?? newSubmitIntent(values.id ? `category-update-${values.id}` : 'category-create');
  saveIntent.value = intent;

  const name = values.name ?? base.name ?? '';
  const parentId = values.parentId === undefined ? (base.parentId ?? null) : values.parentId;

  let payload: CategorySavePayload;
  if (!values.id) {
    payload = { id: 0, name, parentId };
  } else {
    payload = { id: values.id, version: base.version };
    if (name !== base.name) payload.name = name;
    if (parentId !== (base.parentId ?? null)) payload.parentId = parentId;
    if (payload.name === undefined && payload.parentId === undefined) {
      intent.done();
      saveIntent.value = null;
      editing.value = null;
      toastSuccess('没有需要保存的改动');
      return;
    }
  }

  const done = () => {
    intent.done();
    saveIntent.value = null;
    toastSuccess('保存成功');
    editing.value = null;
  };
  save(
    { ...payload, idempotencyKey: intent.key, presentFailure: (err) => presentSaveFailure(err, { payload }) },
    { onSuccess: done },
  );
}

function presentSaveFailure(err: RequestError, ctx: { payload: CategorySavePayload }): boolean {
  if (err.code !== ERR.PRODUCT.CATEGORY_VERSION_CONFLICT) return false;
  // 新建路径不该出这个码；真出了交回兜底 toast——绝不静默
  if (!ctx.payload.id) return false;
  showVersionConflict(ctx.payload, err);
  return true;
}

/**
 * 版本冲突的两条真出路（坑 164）：服务端在 details 里给了 currentVersion。
 * 两条都必须真的换掉状态，否则用户按同一份旧令牌再点保存只会再撞同一个冲突：
 * 「保留我的修改」用 currentVersion 直接重发同一份差量（内容一个字不动）；
 * 「重新加载最新数据」按 id 从服务端树快照里取最新行，取不到就明说没保存。
 */
function showVersionConflict(payload: CategorySavePayload, err: RequestError): void {
  const details = err.details as { currentVersion?: unknown } | undefined;
  const currentVersion = typeof details?.currentVersion === 'number' ? details.currentVersion : null;
  dialog.warning({
    title: '这个分类刚被其他人改过',
    content:
      '为避免覆盖他人的改动，本次修改没有保存。你可以保留当前填写的内容、用最新版本号重新保存；也可以放弃本次修改、重新加载最新数据。',
    positiveText: '保留我的修改',
    negativeText: '重新加载最新数据',
    onPositiveClick: async () => {
      if (currentVersion == null) {
        toastWarning('没能取到最新版本号，本次修改仍未保存，请刷新页面后重试');
        return;
      }
      // 换键：令牌变了就是一次新提交，沿用旧键会被服务端判 content-changed
      saveIntent.value?.done();
      const intent = newSubmitIntent(`category-update-${payload.id}`);
      saveIntent.value = intent;
      save(
        {
          ...payload,
          version: currentVersion,
          idempotencyKey: intent.key,
          presentFailure: (e) => presentSaveFailure(e, { payload }),
        },
        {
          onSuccess: () => {
            intent.done();
            saveIntent.value = null;
            toastSuccess('保存成功');
            editing.value = null;
          },
        },
      );
    },
    onNegativeClick: async () => {
      // 换单：放弃这份修改，下一次保存必须是新意图
      saveIntent.value?.done();
      saveIntent.value = null;
      const fresh = await loadNode(payload.id);
      if (!fresh) {
        editing.value = null;
        toastWarning('这个分类可能已被删除，已关闭编辑窗口，请刷新后重试');
        return;
      }
      editing.value = {
        id: fresh.id,
        parentId: fresh.parentId,
        name: fresh.name,
        version: fresh.version,
      };
      toastWarning('已加载服务端最新内容，请确认后再保存');
    },
  });
}

function handleRemove(id: number, version: number) {
  // 删除是独立命令：每次点击都是一个新意图（同键再来一次会被服务端当成回放）
  const intent = newSubmitIntent(`category-delete-${id}`);
  remove({ id, version, idempotencyKey: intent.key }, {
    onSuccess: () => {
      intent.done();
      toastSuccess('删除成功');
      if (props.selected === id) emit('update:selected', ALL_CATEGORY);
    },
    onError: () => intent.done(),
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
