<script setup lang="ts">
import {
  NButton,
  NDescriptions,
  NDescriptionsItem,
  NDrawer,
  NDrawerContent,
  NTag,
} from 'naive-ui';
import { PRODUCT_STATUS, PRODUCT_STATUS_NAMES, type ProductDto } from '@butler/api-contracts';
import { money } from '@/utils/format';
import { DISABLED_TAG_COLOR } from './product-columns';

/** 商品详情抽屉：只读档案展示；自动维护的采购信息（成本组）在此有查看入口，编辑跳独立表单页 */
defineProps<{ detailRow: ProductDto | null; canSeeCost: boolean }>();
const emit = defineEmits<{ close: []; edit: [row: ProductDto] }>();

function dash(v: string | null | undefined): string {
  return v || '—';
}
</script>

<template>
  <NDrawer
    :show="detailRow != null"
    :width="560"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <NDrawerContent>
      <!-- 状态是整条档案的标志位，放标题行一眼可见 -->
      <template #header>
        <div class="flex items-center gap-[8px]">
          <span>商品详情</span>
        </div>
      </template>
      <template v-if="detailRow">
        <div class="flex items-center gap-[8px] mb-[8px]">
          <h5 class="text-[15px] font-semibold">
            基本信息
          </h5>
          <NTag
            v-if="detailRow"
            size="small"
            :bordered="false"
            :type="detailRow.status === PRODUCT_STATUS.ENABLED ? 'success' : 'default'"
            :color="detailRow.status === PRODUCT_STATUS.ENABLED ? undefined : DISABLED_TAG_COLOR"
          >
            {{ PRODUCT_STATUS_NAMES[detailRow.status] }}
          </NTag>
        </div>
        <NDescriptions
          size="small"
          :column="1"
          label-placement="left"
          bordered
        >
          <!-- 基本信息：编码 → 识别组（名称/规格/品牌/别名）→ 属性组（单位/分类）→ 系统信息（备注/建档时间） -->
          <NDescriptionsItem label="编码">
            {{ detailRow.code }}
          </NDescriptionsItem>
          <NDescriptionsItem label="名称">
            {{ detailRow.name }}
          </NDescriptionsItem>
          <NDescriptionsItem label="规格">
            {{ dash(detailRow.spec) }}
          </NDescriptionsItem>
          <NDescriptionsItem label="品牌">
            {{ dash(detailRow.brandName) }}
          </NDescriptionsItem>
          <NDescriptionsItem label="别名">
            {{ detailRow.aliases.length ? detailRow.aliases.join('、') : '—' }}
          </NDescriptionsItem>
          <NDescriptionsItem label="单位">
            {{ detailRow.unitName }}
          </NDescriptionsItem>
          <NDescriptionsItem label="分类">
            {{ dash(detailRow.categoryName) }}
          </NDescriptionsItem>
          <NDescriptionsItem
            v-if="detailRow.remark"
            label="备注"
          >
            {{ detailRow.remark }}
          </NDescriptionsItem>
          <NDescriptionsItem label="建档时间">
            {{ detailRow.createdAt }}
          </NDescriptionsItem>
        </NDescriptions>

        <h5 class="mt-[16px] mb-[8px] text-[15px] font-semibold">
          价格
        </h5>
        <NDescriptions
          size="small"
          :column="canSeeCost ? 2 : 1"
          label-placement="left"
          bordered
        >
          <NDescriptionsItem label="销售价">
            {{ money(detailRow.salePrice) }}
          </NDescriptionsItem>
          <NDescriptionsItem
            v-if="canSeeCost"
            label="进货价"
          >
            {{ money(detailRow.purchasePrice) }}
          </NDescriptionsItem>
        </NDescriptions>

        <h5 class="mt-[16px] mb-[8px] text-[15px] font-semibold">
          库存
        </h5>
        <NDescriptions
          size="small"
          :column="2"
          label-placement="left"
          bordered
        >
          <NDescriptionsItem label="当前库存">
            {{ detailRow.qty ?? '0' }}
          </NDescriptionsItem>
          <NDescriptionsItem label="库存下限">
            {{ detailRow.minStock ?? '—' }}
          </NDescriptionsItem>
          <NDescriptionsItem label="库存上限">
            {{ detailRow.maxStock ?? '—' }}
          </NDescriptionsItem>
        </NDescriptions>

        <template v-if="canSeeCost">
          <h5 class="mt-[16px] mb-[8px] text-[15px] font-semibold">
            采购信息
          </h5>
          <NDescriptions
            size="small"
            :column="2"
            label-placement="left"
            bordered
          >
            <NDescriptionsItem label="移动均价">
              {{ money(detailRow.avgCost) }}
            </NDescriptionsItem>
            <NDescriptionsItem label="最近进价">
              {{ money(detailRow.lastCostPrice) }}
            </NDescriptionsItem>
            <NDescriptionsItem label="最近入库">
              {{ dash(detailRow.lastPurchaseDate) }}
            </NDescriptionsItem>
            <NDescriptionsItem label="默认供应商">
              {{ dash(detailRow.defaultSupplierName) }}
            </NDescriptionsItem>
          </NDescriptions>
        </template>
      </template>
      <template #footer>
        <div class="flex justify-end gap-[8px]">
          <NButton @click="emit('close')">
            关闭
          </NButton>
          <NButton
            v-if="detailRow"
            type="primary"
            @click="emit('edit', detailRow)"
          >
            编辑
          </NButton>
        </div>
      </template>
    </NDrawerContent>
  </NDrawer>
</template>
