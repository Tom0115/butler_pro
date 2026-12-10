<script setup lang="ts">

defineOptions({ name: 'ProductForm' });
import {
  NButton,
  NCheckbox,
  NForm,
  NFormItem,
  NInput,
  NRadio,
  NRadioGroup,
  NSelect,
  NTooltip,
} from 'naive-ui';
import { useQueryClient } from '@tanstack/vue-query';
import { dictionariesApi } from '@/api/dictionaries';
import { dialog } from '@/api/toast';
import UiIcon from '@/components/ui/ui-icon/UiIcon.vue';
import CategoryCascader from '@/components/domain/CategoryCascader.vue';
import FormShell from '@/components/shells/FormShell.vue';
import CategoryEditModal, { type CategoryEditing } from './category/CategoryEditModal.vue';
import { useCategoryActions, type CategorySavePayload } from './category/use-category-actions';
import { toParentTreeOptions } from './category/category-tree-options';
import { registerTabGuard } from '@/composables/tab-guard';
import { toastSuccess } from '@/api/toast';
import { BRAND_NAME_MAX, TEXT_LIMITS, UNIT_NAME_MAX } from '@butler/api-contracts';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import DictionaryCreateModal from './form/DictionaryCreateModal.vue';
import { useProductForm } from './form/use-product-form';
import { filterBrandOption } from '@/utils/brand-option-filter';

/**
 * 商品新建 / 编辑 / 复制页（3.1）：基础信息（双列）→ 商品价格（表）→ 商品库存（表）→ 底部固定操作栏。
 * 表单逻辑（装载/校验/防重确认/提交）在 use-product-form；品牌/单位下拉支持底部随手新建。
 */
const router = useRouter();
const route = useRoute();
const queryClient = useQueryClient();

const {
  isCreate,
  formRef,
  formModel,
  warningEnabled,
  isDirty,
  discardDraft,
  saving,
  unitOptions,
  unitsLoading,
  brandOptions,
  brandsLoading,
  codeRules,
  nameRule,
  unitRule,
  salePriceRule,
  maxStockRule,
  submit,
} = useProductForm({ onSavedToList: () => void router.push('/product/list') });

// tabKey 单实例换单守卫（2026-10-09）：导航可从任何页发起（列表点修改/复制），守卫走全局
// 注册表（composables/tab-guard.ts）；确认放行后 use-product-form 的路由 watch 重装载新对象
registerTabGuard(route.meta.tabKey ?? 'ProductForm', async () => {
  if (!isDirty()) return true;
  return new Promise<boolean>((resolve) => {
    dialog.warning({
      title: '放弃未保存的修改？',
      content: '当前表单有未保存的修改，切换后将丢失。',
      positiveText: '放弃修改并切换',
      negativeText: '留在本页',
      onPositiveClick: () => resolve(true),
      onNegativeClick: () => resolve(false),
    });
  });
});

// ---- 新增分类：复用分类面板的弹窗与服务端状态收口（保存后树查询级联刷新，本页级联下拉随之更新） ----
const { treeData, save: saveCategory, saving: categorySaving } = useCategoryActions();
const categoryEditing = ref<CategoryEditing>(null);
const categoryParentOptions = computed(() =>
  toParentTreeOptions(treeData.value?.list ?? [], null),
);
function openCategoryModal() {
  categoryEditing.value = { id: '', parentId: null, name: '' };
}
function onCategoryConfirm(values: CategorySavePayload) {
  saveCategory(values, {
    onSuccess: (created) => {
      toastSuccess('分类已创建');
      categoryEditing.value = null;
      // 随手新建场景：创建成功后自动选中新分类到商品表单
      if (!values.id && created?.id) {
        formModel.categoryPath = [created.id];
      }
    },
  });
}

/** 价格表 / 库存表的"单位"列：跟随主单位选择 */
const unitName = computed(
  () =>
    unitOptions.value.find((u) => u.value === formModel.unitId)?.label ?? '（请先选主单位）',
);

const brandCreateOpen = ref(false);
const brandCreating = ref(false);
const unitCreateOpen = ref(false);
const unitCreating = ref(false);

async function submitBrandCreate(values: { name: string; remark?: string }) {
  const existing = brandOptions.value.find(
    (o) => !o.disabled && o.label.trim().toLowerCase() === values.name.trim().toLowerCase(),
  );
  if (existing) {
    formModel.brandId = existing.value;
    brandCreateOpen.value = false;
    toastSuccess('已使用已有品牌');
    return;
  }
  brandCreating.value = true;
  try {
    const r = await dictionariesApi.brandCreate(
      values.remark ? { name: values.name, remark: values.remark } : { name: values.name },
    );
    await queryClient.invalidateQueries({ queryKey: ['dictionaries', 'brand'] });
    formModel.brandId = r.id;
    brandCreateOpen.value = false;
    toastSuccess('品牌已创建');
  } catch {
    return;
  } finally {
    brandCreating.value = false;
  }
}

async function submitUnitCreate(values: { name: string }) {
  const existing = unitOptions.value.find(
    (o) => !o.disabled && o.label.trim().toLowerCase() === values.name.trim().toLowerCase(),
  );
  if (existing) {
    formModel.unitId = existing.value;
    unitCreateOpen.value = false;
    toastSuccess('已使用已有单位');
    return;
  }
  unitCreating.value = true;
  try {
    const r = await dictionariesApi.unitCreate({ name: values.name });
    await queryClient.invalidateQueries({ queryKey: ['dictionaries', 'unit'] });
    formModel.unitId = r.id;
    unitCreateOpen.value = false;
    toastSuccess('单位已创建');
  } catch {
    return;
  } finally {
    unitCreating.value = false;
  }
}

function cancel() {
  // 「取消」必须真的放弃：清草稿/令牌并标干净，否则下次进同一页签还是这份内容，
  // 守卫也会把刚放弃的输入当成未保存修改再拦一次（2026-11-04 商品域审查）
  discardDraft();
  void router.push('/product/list');
}
</script>

<template>
  <form-shell>
    <n-form
      ref="formRef"
      :model="formModel"
      label-placement="left"
      label-width="92"
    >
      <h3 class="mb-4 text-lg font-semibold text-strong">
        基础信息
      </h3>
      <div class="grid max-w-form grid-cols-2 gap-x-[56px]">
        <div>
          <n-form-item
            label="商品名称"
            path="name"
            :rule="nameRule"
          >
            <n-input
              v-model:value="formModel.name"
              :maxlength="TEXT_LIMITS.productName"
              clearable
              placeholder="请输入"
            />
          </n-form-item>
          <n-form-item
            label="规格"
            path="spec"
          >
            <n-input
              v-model:value="formModel.spec"
              :maxlength="TEXT_LIMITS.spec"
              placeholder="请输入商品的规格/型号，如 500ml"
            />
          </n-form-item>
          <n-form-item
            label="主单位"
            path="unitId"
            :rule="unitRule"
          >
            <div class="flex w-full items-center gap-2">
              <n-select
                v-model:value="formModel.unitId"
                :options="unitOptions"
                :loading="unitsLoading"
                filterable
                clearable
                placeholder="请选择"
                class="min-w-0 flex-1"
              />
              <n-button
                class="flex-none"
                @click="unitCreateOpen = true"
              >
                <template #icon>
                  <ui-icon
                    name="plus"
                    :size="14"
                  />
                </template>
                新增单位
              </n-button>
            </div>
          </n-form-item>
          <n-form-item
            label="别名"
            path="aliases"
          >
            <n-select
              v-model:value="formModel.aliases"
              multiple
              tag
              filterable
              :show-arrow="false"
              placeholder="输入店内叫法后回车，用于搜索匹配"
              :max-tag-count="20"
            />
          </n-form-item>
          <n-form-item
            label="备注"
            path="remark"
          >
            <n-input
              v-model:value="formModel.remark"
              type="textarea"
              :rows="2"
              :maxlength="TEXT_LIMITS.longRemark"
              placeholder="请输入"
            />
          </n-form-item>
        </div>

        <div>
          <n-form-item
            label="商品编码"
            path="code"
            :rule="codeRules"
          >
            <n-input
              v-model:value="formModel.code"
              :maxlength="TEXT_LIMITS.productCode"
              placeholder="留空自动分配，也可填编号/货号/款号"
            />
          </n-form-item>
          <n-form-item
            label="商品分类"
            path="categoryPath"
          >
            <category-cascader v-model:value="formModel.categoryPath" />
            <n-button
              text
              type="primary"
              class="ml-2! flex-none"
              @click="openCategoryModal"
            >
              新增分类
            </n-button>
          </n-form-item>
          <n-form-item
            label="品牌"
            path="brandId"
          >
            <div class="flex w-full items-center gap-2">
              <n-select
                v-model:value="formModel.brandId"
                :options="brandOptions"
                :loading="brandsLoading"
                :filter="filterBrandOption"
                filterable
                clearable
                placeholder="请选择"
                class="min-w-0 flex-1"
              />
              <n-button
                class="flex-none"
                @click="brandCreateOpen = true"
              >
                <template #icon>
                  <ui-icon
                    name="plus"
                    :size="14"
                  />
                </template>
                新增品牌
              </n-button>
            </div>
          </n-form-item>
          <n-form-item
            v-if="route.name !== 'ProductCreate'"
            label="状态"
            path="status"
          >
            <n-radio-group v-model:value="formModel.status">
              <n-radio value="enabled">
                启用
              </n-radio>
              <n-radio value="disabled">
                停用
              </n-radio>
            </n-radio-group>
          </n-form-item>
        </div>
      </div>

      <h3 class="mt-6 mb-3 text-lg font-semibold text-strong">
        商品价格
      </h3>
      <table class="w-full max-w-form border-collapse text-base">
        <thead>
          <tr class="bg-surface-muted">
            <th
              class="w-[200px] border border-line-weak py-3 text-center font-semibold text-strong"
            >
              单位
            </th>
            <th
              class="border border-line-weak py-3 text-center font-semibold text-strong"
            >
              进货价
            </th>
            <th
              class="border border-line-weak py-3 text-center font-semibold text-strong"
            >
              销售价 <span class="text-error">*</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="border border-line-weak px-3 py-2 text-center">
              {{ unitName }}
            </td>
            <td class="border border-line-weak px-3 py-2">
              <money-input
                v-model:model-value="formModel.purchasePrice"
                :precision="2"
                min="0"
                class="w-full"
              />
            </td>
            <td class="border border-line-weak px-3 py-2">
              <n-form-item
                path="salePrice"
                :rule="salePriceRule"
                :show-label="false"
                :show-feedback="false"
              >
                <money-input
                  v-model:model-value="formModel.salePrice"
                  :precision="2"
                  min="0"
                  placeholder="必填"
                  class="w-full"
                />
              </n-form-item>
            </td>
          </tr>
        </tbody>
      </table>

      <h3 class="mt-6 mb-3 text-lg font-semibold text-strong">
        商品库存
      </h3>
      <div class="flex items-center gap-1">
        <n-checkbox v-model:checked="warningEnabled">
          启用库存预警
        </n-checkbox>
        <n-tooltip :style="{ maxWidth: '240px' }">
          <template #trigger>
            <ui-icon
              name="circle-help"
              :size="14"
              class="cursor-help text-faint"
            />
          </template>
          开启后可设补货线/压货线，越界的商品会在实时库存的预警列标出
        </n-tooltip>
      </div>
      <div
        v-if="warningEnabled"
        class="mt-2.5 flex gap-6"
      >
        <n-form-item
          label="补货线"
          path="minStock"
          label-width="72"
        >
          <money-input
            v-model:model-value="formModel.minStock"
            :precision="2"
            min="0"
            placeholder="低于即预警"
            class="w-[160px]"
          />
        </n-form-item>
        <n-form-item
          label="压货线"
          path="maxStock"
          label-width="72"
          :rule="maxStockRule"
        >
          <money-input
            v-model:model-value="formModel.maxStock"
            :precision="2"
            min="0"
            placeholder="高于即预警"
            class="w-[160px]"
          />
        </n-form-item>
      </div>

      <!-- 初始库存为建档归档：新建可填，编辑只读展示（改库存走库存调整） -->
      <table class="mt-3 w-full max-w-form border-collapse text-base">
        <thead>
          <tr class="bg-surface-muted">
            <th
              class="w-[200px] border border-line-weak py-3 text-center font-semibold text-strong"
            >
              单位
            </th>
            <th
              class="border border-line-weak py-3 text-center font-semibold text-strong"
            >
              <span class="inline-flex items-center justify-center gap-1">
                初始库存
                <n-tooltip
                  v-if="isCreate"
                  :style="{ maxWidth: '240px' }"
                >
                  <template #trigger>
                    <ui-icon
                      name="circle-help"
                      :size="13"
                      class="cursor-help text-faint"
                    />
                  </template>
                  启用本软件前已有的库存
                </n-tooltip>
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="border border-line-weak px-3 py-2 text-center">
              {{ unitName }}
            </td>
            <td class="border border-line-weak px-3 py-2">
              <money-input
                v-if="isCreate"
                v-model:model-value="formModel.initialQty"
                :precision="2"
                min="0"
                placeholder="0 = 不生成期初流水"
                class="w-full"
              />
              <span v-else>{{ formModel.initialQty }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </n-form>

    <category-edit-modal
      :editing="categoryEditing"
      :parent-options="categoryParentOptions"
      :saving="categorySaving"
      confirm-text="新增并选中"
      @confirm="onCategoryConfirm"
      @cancel="categoryEditing = null"
    />
    <dictionary-create-modal
      :show="unitCreateOpen"
      title="新建单位"
      label="单位名称"
      :name-max="UNIT_NAME_MAX"
      :saving="unitCreating"
      @update:show="unitCreateOpen = $event"
      @submit="submitUnitCreate"
    />
    <dictionary-create-modal
      :show="brandCreateOpen"
      title="新建品牌"
      label="品牌名称"
      :name-max="BRAND_NAME_MAX"
      with-remark
      :saving="brandCreating"
      @update:show="brandCreateOpen = $event"
      @submit="submitBrandCreate"
    />
    <template #footer>
      <n-button @click="cancel">
        取 消
      </n-button>
      <n-button
        v-if="isCreate"
        :loading="saving"
        @click="submit('saveAndNew')"
      >
        保存并新增
      </n-button>
      <n-button
        type="primary"
        :loading="saving"
        @click="submit('save')"
      >
        保 存
      </n-button>
    </template>
  </form-shell>
</template>
