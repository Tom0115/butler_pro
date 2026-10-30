<script setup lang="ts">
import { NButton, NInput, NSelect } from 'naive-ui';
import type { InputInst, SelectFilter, SelectInst } from 'naive-ui';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
defineOptions({ name: 'CreatableSelect' });

const props = withDefaults(
  defineProps<{
    value: number | null;
    /** disabled 项灰显禁选（如停用品牌——仅当当前值指向它时由父级并入） */
    options: Array<{ value: number; label: string; disabled?: boolean; searchToken?: string }>;
    loading?: boolean;
    placeholder?: string;
    /** 自定义本地过滤（品牌传 filterBrandOption 命中拼音/首字母；单位不传走 NSelect 默认 label 匹配） */
    filter?: SelectFilter;
    /** 菜单底部"新增"入口文案（如 新增品牌） */
    createLabel: string;
    /** 新建回调：返回新项 id，组件随即选中它 */
    onCreate: (name: string) => Promise<number>;
    /** 新增输入框的长度上限，必须与契约的 nameField 上限一致（单位 20 / 品牌 50）：
     *  写死一个值会让"界面放行、提交才报错"，用户白敲一遍 */
    maxlength?: number;
  }>(),
  { loading: false, placeholder: '请选择', filter: undefined, maxlength: 50 },
);

const emit = defineEmits<{ 'update:value': [value: number | null] }>();

/**
 * 可搜索下拉 + 菜单底部"+ 新增 xx"（参考图交互）：点新增在原位展开输入框，
 * 回车/确定 → 调用 onCreate 新建 → 自动选中新项并收起菜单。
 *
 * 焦点约定（NSelect 菜单关闭的根源都在焦点）：
 * - naive 的 NButton 在 mousedown 里会主动 focus 自己（button/src/Button.mjs 的
 *   handleMousedown），焦点离开触发器 → NSelect 关菜单；菜单里紧跟 action 插槽的
 *   tabindex=0 FocusDetector 又会在按钮被 v-if 卸载后接管焦点 → onTabOut。
 *   mousedown.prevent 只拦浏览器的默认聚焦，拦不住组件自己调 focus()（2026-10-30 GUI
 *   实测：真实鼠标点「新增」时菜单直接关上、输入行不出现，自动化点 click 反而"正常"）。
 *   故 action 区所有按钮一律 :focusable="false"——NButton 不抢焦点，菜单全程稳住。
 * - 聚焦中的输入框卸载前必须先把焦点移回触发器（"取消"路径 selectRef.focusInput()），否则
 *   同样顺延到 FocusDetector 关菜单；聚焦输入框本身是安全的（relatedTarget 在菜单内，
 *   naive 的 blur 守卫会放行）。"确认"路径例外：菜单本就要收起，成功后显式 blur 让 select 失焦。
 */
const show = ref(false);
const adding = ref(false);
const newName = ref('');
const creating = ref(false);
const selectRef = ref<SelectInst | null>(null);
const inputRef = ref<InputInst | null>(null);

function focusNewNameInput() {
  void nextTick(() => inputRef.value?.focus());
}

// 菜单因任意路径关闭（选中选项、点外部）都复位新增态，避免下次打开残留输入行
watch(show, (v) => {
  if (!v) {
    adding.value = false;
    newName.value = '';
  }
});

function startAdd() {
  adding.value = true;
  newName.value = '';
  focusNewNameInput();
}
function cancelAdd() {
  // filterable 下 focus() 只聚焦 wrapper 且会重渲染输入框，焦点会被顺延到表单下一个控件；
  // focusInput() 才是直接聚焦触发器文本框
  selectRef.value?.focusInput();
  adding.value = false;
  newName.value = '';
}
async function confirmAdd() {
  const name = newName.value.trim();
  if (!name || creating.value) return;
  creating.value = true;
  try {
    const id = await props.onCreate(name);
    emit('update:value', id);
    // 确认路径：菜单收起且 select 直接失焦，不把焦点还给触发器（区别于"取消"路径）；
    // nextTick 等 naive 的 onTabOut 重聚焦触发器之后再 blur
    adding.value = false;
    newName.value = '';
    show.value = false;
    void nextTick(() => selectRef.value?.blur());
  } catch {
    // 业务错误（如重名）已由请求层统一 toast：输入行与已敲的名字原样保留，
    // 用户改个名就能重试——这里吞掉错误只是避免 async click handler 抛未捕获拒绝
  } finally {
    creating.value = false;
  }
}
// 新增区域的 keydown 已在外层 stop，不再冒泡到 NSelect 的键盘处理（否则 Enter 会
// toggle 菜单高亮项、方向键会移动高亮）；Enter/Escape 在这里自行处理，输入法组合中的 Enter 忽略
function onNameKeydown(e: KeyboardEvent) {
  if (e.isComposing) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    void confirmAdd();
  } else if (e.key === 'Escape') {
    cancelAdd();
  }
}
</script>

<template>
  <n-select
    ref="selectRef"
    v-model:show="show"
    :value="value"
    :options="options"
    :loading="loading"
    :placeholder="placeholder"
    :filter="filter"
    filterable
    clearable
    @update:value="(v: number | null) => emit('update:value', v)"
  >
    <template #action>
      <div @keydown.stop>
        <div
          v-if="adding"
          class="flex items-center gap-1.5"
        >
          <n-input
            ref="inputRef"
            v-model:value="newName"
            size="small"
            :maxlength="maxlength"
            :placeholder="createLabel"
            @keydown="onNameKeydown"
          />
          <n-button
            size="small"
            :focusable="false"
            type="primary"
            :loading="creating"
            @mousedown.prevent
            @click="confirmAdd"
          >
            确定
          </n-button>
          <n-button
            size="small"
            :focusable="false"
            @mousedown.prevent
            @click="cancelAdd"
          >
            取消
          </n-button>
        </div>
        <n-button
          v-else
          text
          :focusable="false"
          type="primary"
          size="small"
          @mousedown.prevent
          @click="startAdd"
        >
          <template #icon>
            <ui-icon
              name="plus"
              :size="14"
            />
          </template>
          {{ createLabel }}
        </n-button>
      </div>
    </template>
  </n-select>
</template>
