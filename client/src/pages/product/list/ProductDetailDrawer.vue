<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { useQuery } from '@tanstack/vue-query';
import {
  NButton,
  NDescriptions,
  NDescriptionsItem,
  NDrawer,
  NDrawerContent,
  NSpin,
  NTag,
} from 'naive-ui';
import {
  PRICE_TARGET_NAMES,
  PRODUCT_STATUS,
  PRODUCT_STATUS_NAMES,
  type ProductDto,
} from '@butler/api-contracts';
import { money } from '@/utils/format';
import { productApi } from '@/api/product';
import { DISABLED_TAG_COLOR } from './product-columns';
defineOptions({ name: 'ProductDetailDrawer' });

const props = defineProps<{ productId: number | null }>();
const emit = defineEmits<{ close: []; edit: [row: ProductDto] }>();
const router = useRouter();

const { data: detail, isFetching } = useQuery({
  queryKey: computed(() => ['product', 'detail', props.productId]),
  queryFn: () => productApi.productDetail({ id: props.productId! }),
  enabled: computed(() => props.productId != null),
  placeholderData: (prev) => prev,
});

const { data: history } = useQuery({
  queryKey: computed(() => ['product', 'price-history', props.productId]),
  queryFn: () => productApi.productPriceHistory({ id: props.productId! }),
  enabled: computed(() => props.productId != null),
});

const { data: saleAvg } = useQuery({
  queryKey: computed(() => ['product', 'sale-avg', props.productId]),
  queryFn: () => productApi.productSaleAvg({ id: props.productId! }),
  enabled: computed(() => props.productId != null),
});

function dash(v: string | null | undefined): string {
  return v || '—';
}

const deviationText = computed(() => {
  const avg = saleAvg.value?.avgUnitPrice;
  if (avg == null) return null;
  const pct = Number(saleAvg.value?.deviationPct ?? 0);
  if (pct === 0) return '持平';
  return pct < 0 ? `低 ${Math.abs(pct)}%` : `高 ${pct}%`;
});

const returnText = computed(() => {
  const qty = Number(saleAvg.value?.returnQty ?? 0);
  if (!qty) return null;
  const rate = Number(saleAvg.value?.returnRate ?? 0);
  return `退货 ${qty}（退货率 ${rate}%）`;
});

function openRecords() {
  if (!detail.value) return;
  void router.push({ path: '/inventory/records', query: { keyword: detail.value.code } });
}
function openSales() {
  if (!detail.value) return;
  void router.push({ path: '/sale/list', query: { keyword: detail.value.code } });
}
</script>

<template>
  <n-drawer
    :show="productId != null"
    :width="560"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <n-drawer-content>
      <template #header>
        <div class="flex items-center gap-2">
          <span>商品详情</span>
        </div>
      </template>
      <n-spin :show="isFetching && !detail">
        <template v-if="detail">
          <div class="flex items-center gap-2 mb-2">
            <h5 class="text-lg font-semibold">
              基本信息
            </h5>
            <n-tag
              size="small"
              :bordered="false"
              :type="detail.status === PRODUCT_STATUS.ENABLED ? 'success' : 'default'"
              :color="detail.status === PRODUCT_STATUS.ENABLED ? undefined : DISABLED_TAG_COLOR"
            >
              {{ PRODUCT_STATUS_NAMES[detail.status] }}
            </n-tag>
          </div>
          <n-descriptions
            size="small"
            :column="1"
            label-placement="left"
            bordered
          >
            <n-descriptions-item label="编码">
              {{ detail.code }}
            </n-descriptions-item>
            <n-descriptions-item label="名称">
              {{ detail.name }}
            </n-descriptions-item>
            <n-descriptions-item label="规格">
              {{ dash(detail.spec) }}
            </n-descriptions-item>
            <n-descriptions-item label="品牌">
              {{ dash(detail.brandName) }}
            </n-descriptions-item>
            <n-descriptions-item label="别名">
              {{ detail.aliases.length ? detail.aliases.join('、') : '—' }}
            </n-descriptions-item>
            <n-descriptions-item label="单位">
              {{ detail.unitName }}
            </n-descriptions-item>
            <n-descriptions-item label="分类">
              {{ dash(detail.categoryName) }}
            </n-descriptions-item>
            <n-descriptions-item
              v-if="detail.remark"
              label="备注"
            >
              {{ detail.remark }}
            </n-descriptions-item>
            <n-descriptions-item label="建档时间">
              {{ detail.createdAt }}
            </n-descriptions-item>
          </n-descriptions>

          <h5 class="mt-4 mb-2 text-lg font-semibold">
            价格
          </h5>
          <n-descriptions
            size="small"
            :column="2"
            label-placement="left"
            bordered
          >
            <n-descriptions-item label="销售价">
              {{ money(detail.salePrice) }}
            </n-descriptions-item>
            <n-descriptions-item label="进货价">
              {{ money(detail.purchasePrice) }}
            </n-descriptions-item>
            <n-descriptions-item label="近30天成交">
              <template v-if="saleAvg?.avgUnitPrice != null && deviationText">
                <span class="tabular-nums">{{ money(saleAvg.avgUnitPrice) }}</span>
                <span class="ml-1.5 text-weak">（{{ deviationText }} · {{ Number(saleAvg.qty) }} {{ detail.unitName }}）</span>
                <span
                  v-if="returnText"
                  class="ml-1.5 text-weak"
                >{{ returnText }}</span>
              </template>
              <template v-else>
                <span class="text-weak">近 30 天无成交</span>
              </template>
            </n-descriptions-item>
          </n-descriptions>

          <h5 class="mt-4 mb-2 text-lg font-semibold">
            价格变动
          </h5>
          <div
            v-if="history?.list.length"
            class="flex flex-col gap-1.5 rounded-md border border-line px-3 py-3"
          >
            <div
              v-for="row in history.list"
              :key="row.id"
              class="flex items-center gap-2 text-sm"
            >
              <span class="whitespace-nowrap text-weak">{{ row.createdAt }}</span>
              <span class="whitespace-nowrap text-weak">{{ row.username ?? '' }}</span>
              <n-tag
                size="small"
                :bordered="false"
                :type="row.target === 'sale' ? 'success' : 'warning'"
              >
                {{ PRICE_TARGET_NAMES[row.target] }}
              </n-tag>
              <span class="tabular-nums">
                {{ row.fromPrice ?? '建档' }} → {{ row.toPrice ?? '清空' }}
              </span>
            </div>
          </div>
          <div
            v-if="history?.hasMore"
            class="mt-1 text-xs text-weak"
          >
            仅显示最近 100 条变动
          </div>
          <div
            v-else-if="history"
            class="rounded-md border border-line px-3 py-3 text-sm text-weak"
          >
            暂无变动记录
          </div>

          <h5 class="mt-4 mb-2 text-lg font-semibold">
            库存
          </h5>
          <n-descriptions
            size="small"
            :column="2"
            label-placement="left"
            bordered
          >
            <n-descriptions-item label="当前库存">
              {{ detail.qty ?? '0' }}
            </n-descriptions-item>
            <n-descriptions-item label="补货线">
              {{ detail.minStock ?? '' }}
            </n-descriptions-item>
            <n-descriptions-item label="压货线">
              {{ detail.maxStock ?? '' }}
            </n-descriptions-item>
          </n-descriptions>

          <div class="mt-3 flex gap-2">
            <n-button
              size="small"
              @click="openRecords"
            >
              出入库流水
            </n-button>
            <n-button
              size="small"
              @click="openSales"
            >
              销售单列表
            </n-button>
          </div>
        </template>
      </n-spin>
      <template #footer>
        <div class="flex justify-end gap-2">
          <n-button @click="emit('close')">
            关闭
          </n-button>
          <n-button
            v-if="detail"
            type="primary"
            @click="emit('edit', detail)"
          >
            编辑
          </n-button>
        </div>
      </template>
    </n-drawer-content>
  </n-drawer>
</template>
