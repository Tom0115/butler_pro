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
import { productApi } from '@/api/product';
import { catalogApi } from '@/api/catalog';
import AppIcon from '@/components/app-icon/app-icon.vue';
import CategoryCascader from '@/components/select/category-cascader.vue';
import CategoryEditModal, { type CategoryEditing } from './category/category-edit-modal.vue';
import { useCategoryActions, type CategorySavePayload } from './category/use-category-actions';
import { parentCandidates } from './category/category-tree-options';
import { usePermission } from '@/composables/use-permission';
import { toastSuccess } from '@/api/toast';
import MoneyInput from '@/components/money-input/money-input.vue';
import CreatableSelect from './form/creatable-select.vue';
import { useProductForm } from './form/use-product-form';

/**
 * 商品新建 / 编辑 / 复制页（3.1）：基础信息（双列）→ 商品价格（表）→ 商品库存（表）→ 底部固定操作栏。
 * 表单逻辑（装载/校验/防重确认/提交）在 use-product-form；品牌/单位下拉支持底部随手新建。
 */
const router = useRouter();
const queryClient = useQueryClient();

const {
  isCreate,
  canSeeCost,
  formRef,
  formModel,
  warningEnabled,
  saving,
  unitOptions,
  unitsLoading,
  brandOptions,
  brandsLoading,
  codeRules,
  nameRule,
  unitRule,
  salePriceRule,
  submit,
  fillCode,
} = useProductForm({ onSavedToList: () => void router.push('/product/list') });

// ---- 新增分类：复用分类面板的弹窗与服务端状态收口（保存后树查询级联刷新，本页级联下拉随之更新） ----
const { has } = usePermission();
const canManageCategory = has('product.manage');
const { treeData, save: saveCategory, saving: categorySaving } = useCategoryActions();
const categoryEditing = ref<CategoryEditing>(null);
const categoryParentOptions = computed(() =>
  parentCandidates(treeData.value?.list ?? [], null),
);
function openCategoryModal() {
  categoryEditing.value = { id: 0, parentId: null, name: '', sortOrder: undefined };
}
function onCategoryConfirm(values: CategorySavePayload) {
  saveCategory(values, {
    onSuccess: (created) => {
      toastSuccess('分类已创建');
      categoryEditing.value = null;
      // 随手新建场景：创建成功后自动选中新分类到商品表单
      if (values.id === 0 && created?.id) {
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

async function createBrand(name: string) {
  const r = await productApi.brandEnsure({ name });
  // 品牌/单位查询统一挂 ['catalog', <域>] 前缀（见 use-product-form），失效域前缀即可全刷
  void queryClient.invalidateQueries({ queryKey: ['catalog', 'brand'] });
  return r.id;
}
async function createUnit(name: string) {
  const r = await catalogApi.unitCreate({ name });
  void queryClient.invalidateQueries({ queryKey: ['catalog', 'unit'] });
  return r.id;
}

function cancel() {
  void router.push('/product/list');
}
</script>

<template>
  <div class="flex h-full min-h-0 w-full flex-col">
    <NScrollbar class="flex-1">
      <div class="px-[20px] pt-[20px] pb-[32px]">
        <NForm
          ref="formRef"
          :model="formModel"
          label-placement="left"
          label-width="92"
        >
          <h3 class="mb-[16px] text-[16px] font-semibold text-black/88">
            基础信息
          </h3>
          <div class="grid max-w-[1040px] grid-cols-2 gap-x-[56px]">
            <div>
              <NFormItem
                label="商品名称"
                path="name"
                :rule="nameRule"
              >
                <NInput
                  v-model:value="formModel.name"
                  :maxlength="100"
                  clearable
                  placeholder="请输入"
                />
              </NFormItem>
              <NFormItem
                label="规格"
                path="spec"
              >
                <NInput
                  v-model:value="formModel.spec"
                  :maxlength="50"
                  placeholder="请输入商品的规格/型号，如 500ml"
                />
              </NFormItem>
              <NFormItem
                label="主单位"
                path="unitId"
                :rule="unitRule"
              >
                <CreatableSelect
                  v-model:value="formModel.unitId"
                  :options="unitOptions"
                  :loading="unitsLoading"
                  create-label="新增单位"
                  :on-create="createUnit"
                />
              </NFormItem>
              <NFormItem
                label="别名"
                path="aliases"
              >
                <NSelect
                  v-model:value="formModel.aliases"
                  multiple
                  tag
                  filterable
                  :show-arrow="false"
                  placeholder="输入店内叫法后回车，用于搜索匹配"
                  :max-tag-count="20"
                />
              </NFormItem>
              <NFormItem
                label="备注"
                path="remark"
              >
                <NInput
                  v-model:value="formModel.remark"
                  type="textarea"
                  :rows="2"
                  :maxlength="500"
                  placeholder="请输入"
                />
              </NFormItem>
            </div>

            <div>
              <NFormItem
                label="商品编码"
                path="code"
                :rule="codeRules"
              >
                <NInput
                  v-model:value="formModel.code"
                  :maxlength="32"
                  placeholder="编号/货号/款号，便于内部管理"
                />
                <NButton
                  text
                  type="primary"
                  class="ml-[10px]! flex-none"
                  @click="fillCode"
                >
                  自动生成
                </NButton>
              </NFormItem>
              <NFormItem
                label="商品分类"
                path="categoryPath"
              >
                <CategoryCascader v-model:value="formModel.categoryPath" />
                <NButton
                  v-if="canManageCategory"
                  text
                  type="primary"
                  class="ml-[8px]! flex-none"
                  @click="openCategoryModal"
                >
                  新增分类
                </NButton>
              </NFormItem>
              <NFormItem
                label="品牌"
                path="brandId"
              >
                <CreatableSelect
                  v-model:value="formModel.brandId"
                  :options="brandOptions"
                  :loading="brandsLoading"
                  create-label="新增品牌"
                  :on-create="createBrand"
                />
              </NFormItem>
              <NFormItem
                label="状态"
                path="status"
              >
                <NRadioGroup v-model:value="formModel.status">
                  <NRadio value="enabled">
                    启用
                  </NRadio>
                  <NRadio value="disabled">
                    停用
                  </NRadio>
                </NRadioGroup>
              </NFormItem>
            </div>
          </div>

          <h3 class="mt-[24px] mb-[12px] text-[16px] font-semibold text-black/88">
            商品价格
          </h3>
          <table class="w-full max-w-[1040px] border-collapse text-[14px]">
            <thead>
              <tr class="bg-[#fafafa]">
                <th
                  class="w-[200px] border border-[#f0f0f0] py-[10px] text-center font-semibold text-black/88"
                >
                  单位
                </th>
                <th
                  v-if="canSeeCost"
                  class="border border-[#f0f0f0] py-[10px] text-center font-semibold text-black/88"
                >
                  进货价
                </th>
                <th
                  class="border border-[#f0f0f0] py-[10px] text-center font-semibold text-black/88"
                >
                  销售价 <span class="text-[#d03050]">*</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td class="border border-[#f0f0f0] px-[12px] py-[8px] text-center">
                  {{ unitName }}
                </td>
                <td
                  v-if="canSeeCost"
                  class="border border-[#f0f0f0] px-[12px] py-[8px]"
                >
                  <MoneyInput
                    v-model:model-value="formModel.purchasePrice"
                    :precision="2"
                    min="0"
                    class="w-full"
                  />
                </td>
                <td class="border border-[#f0f0f0] px-[12px] py-[8px]">
                  <NFormItem
                    path="salePrice"
                    :rule="salePriceRule"
                    :show-label="false"
                    :show-feedback="false"
                  >
                    <MoneyInput
                      v-model:model-value="formModel.salePrice"
                      :precision="2"
                      min="0"
                      placeholder="必填"
                      class="w-full"
                    />
                  </NFormItem>
                </td>
              </tr>
            </tbody>
          </table>

          <h3 class="mt-[24px] mb-[12px] text-[16px] font-semibold text-black/88">
            商品库存
          </h3>
          <div class="flex items-center gap-[4px]">
            <NCheckbox v-model:checked="warningEnabled">
              启用库存预警
            </NCheckbox>
            <NTooltip :style="{ maxWidth: '240px' }">
              <template #trigger>
                <AppIcon
                  name="circle-help"
                  :size="14"
                  class="cursor-help text-black/35"
                />
              </template>
              开启后可设库存下限/上限，越界的商品会在库存预警页提示
            </NTooltip>
          </div>
          <div
            v-if="warningEnabled"
            class="mt-[10px] flex gap-[24px]"
          >
            <NFormItem
              label="库存下限"
              path="minStock"
              label-width="72"
            >
              <MoneyInput
                v-model:model-value="formModel.minStock"
                :precision="2"
                min="0"
                placeholder="低于即预警"
                class="w-[160px]"
              />
            </NFormItem>
            <NFormItem
              label="库存上限"
              path="maxStock"
              label-width="72"
            >
              <MoneyInput
                v-model:model-value="formModel.maxStock"
                :precision="2"
                min="0"
                placeholder="高于即预警"
                class="w-[160px]"
              />
            </NFormItem>
          </div>

          <!-- 初始库存/初始成本为建档归档：新建可填，编辑只读展示（改库存走库存调整，成本由入库按 A3 重算） -->
          <table class="mt-[12px] w-full max-w-[1040px] border-collapse text-[14px]">
            <thead>
              <tr class="bg-[#fafafa]">
                <th
                  class="w-[200px] border border-[#f0f0f0] py-[10px] text-center font-semibold text-black/88"
                >
                  单位
                </th>
                <th
                  class="border border-[#f0f0f0] py-[10px] text-center font-semibold text-black/88"
                >
                  <span class="inline-flex items-center justify-center gap-[4px]">
                    初始库存
                    <NTooltip
                      v-if="isCreate"
                      :style="{ maxWidth: '240px' }"
                    >
                      <template #trigger>
                        <AppIcon
                          name="circle-help"
                          :size="13"
                          class="cursor-help text-black/35"
                        />
                      </template>
                      启用本软件前已有的库存，录入后成本与毛利才算得准
                    </NTooltip>
                  </span>
                </th>
                <th
                  v-if="canSeeCost"
                  class="border border-[#f0f0f0] py-[10px] text-center font-semibold text-black/88"
                >
                  <span class="inline-flex items-center justify-center gap-[4px]">
                    初始成本
                    <NTooltip
                      v-if="isCreate"
                      :style="{ maxWidth: '240px' }"
                    >
                      <template #trigger>
                        <AppIcon
                          name="circle-help"
                          :size="13"
                          class="cursor-help text-black/35"
                        />
                      </template>
                      初始库存的进货单价，作为移动加权均价的初值
                    </NTooltip>
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td class="border border-[#f0f0f0] px-[12px] py-[8px] text-center">
                  {{ unitName }}
                </td>
                <td class="border border-[#f0f0f0] px-[12px] py-[8px]">
                  <MoneyInput
                    v-if="isCreate"
                    v-model:model-value="formModel.initialQty"
                    :precision="2"
                    min="0"
                    placeholder="0 = 不生成期初流水"
                    class="w-full"
                  />
                  <span v-else>{{ formModel.initialQty || '0.00' }}</span>
                </td>
                <td
                  v-if="canSeeCost"
                  class="border border-[#f0f0f0] px-[12px] py-[8px]"
                >
                  <MoneyInput
                    v-if="isCreate"
                    v-model:model-value="formModel.initialAvgCost"
                    :precision="2"
                    min="0"
                    placeholder="作为移动加权均价初值"
                    class="w-full"
                  />
                  <span v-else>{{ formModel.initialAvgCost || '—' }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </NForm>
      </div>
    </NScrollbar>

    <div
      class="flex flex-none items-center justify-center gap-[12px] border-t border-[#f0f0f0] bg-white py-[12px]"
    >
      <NButton @click="cancel">
        取 消
      </NButton>
      <NButton
        v-if="isCreate"
        :loading="saving"
        @click="submit('saveAndNew')"
      >
        保存并新增
      </NButton>
      <NButton
        type="primary"
        :loading="saving"
        @click="submit('save')"
      >
        保 存
      </NButton>
    </div>

    <CategoryEditModal
      :editing="categoryEditing"
      :parent-options="categoryParentOptions"
      :saving="categorySaving"
      confirm-text="新增并选中"
      @confirm="onCategoryConfirm"
      @cancel="categoryEditing = null"
    />
  </div>
</template>
