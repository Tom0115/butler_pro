<script setup lang="ts">
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import {
  NButton,
  NDescriptions,
  NDescriptionsItem,
  NDrawer,
  NDrawerContent,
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

/** 商品详情抽屉：只读档案展示 + 价格变动时间线；编辑跳独立表单页 */
const props = defineProps<{ detailRow: ProductDto | null; canSeeCost: boolean }>();
const emit = defineEmits<{ close: []; edit: [row: ProductDto] }>();

function dash(v: string | null | undefined): string {
  return v || '—';
}

// 价格变动历史：进货价行已由服务端按 product.cost 过滤；queryKey 挂在 ['product'] 下，
// 行内改价的 invalidateQueries(['product']) 会连带刷新本查询
const { data: history } = useQuery({
  queryKey: computed(() => ['product', 'price-history', props.detailRow?.id]),
  queryFn: () => productApi.productPriceHistory({ id: props.detailRow!.id }),
  enabled: computed(() => props.detailRow != null),
});

// 近 30 天成交统计（成交偏差分析）：数量加权均价 vs 零售价——标价实价两张皮的纠偏信号
const { data: saleAvg } = useQuery({
  queryKey: computed(() => ['product', 'sale-avg', props.detailRow?.id]),
  queryFn: () => productApi.productSaleAvg({ id: props.detailRow!.id }),
  enabled: computed(() => props.detailRow != null),
});

// 偏差文案：-9.00 → "低 9%"（Number 转换自然去尾零）、+8.00 → "高 8%"、0 → "持平"
const deviationText = computed(() => {
  const avg = saleAvg.value?.avgUnitPrice;
  if (avg == null) return null;
  const pct = Number(saleAvg.value?.deviationPct ?? 0);
  if (pct === 0) return '持平';
  return pct < 0 ? `低 ${Math.abs(pct)}%` : `高 ${pct}%`;
});
</script>

<template>
  <n-drawer
    :show="detailRow != null"
    :width="560"
    @update:show="(v: boolean) => !v && emit('close')"
  >
    <n-drawer-content>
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
          <n-tag
            v-if="detailRow"
            size="small"
            :bordered="false"
            :type="detailRow.status === PRODUCT_STATUS.ENABLED ? 'success' : 'default'"
            :color="detailRow.status === PRODUCT_STATUS.ENABLED ? undefined : DISABLED_TAG_COLOR"
          >
            {{ PRODUCT_STATUS_NAMES[detailRow.status] }}
          </n-tag>
        </div>
        <n-descriptions
          size="small"
          :column="1"
          label-placement="left"
          bordered
        >
          <!-- 基本信息：编码 → 识别组（名称/规格/品牌/别名）→ 属性组（单位/分类）→ 系统信息（备注/建档时间） -->
          <n-descriptions-item label="编码">
            {{ detailRow.code }}
          </n-descriptions-item>
          <n-descriptions-item label="名称">
            {{ detailRow.name }}
          </n-descriptions-item>
          <n-descriptions-item label="规格">
            {{ dash(detailRow.spec) }}
          </n-descriptions-item>
          <n-descriptions-item label="品牌">
            {{ dash(detailRow.brandName) }}
          </n-descriptions-item>
          <n-descriptions-item label="别名">
            {{ detailRow.aliases.length ? detailRow.aliases.join('、') : '—' }}
          </n-descriptions-item>
          <n-descriptions-item label="单位">
            {{ detailRow.unitName }}
          </n-descriptions-item>
          <n-descriptions-item label="分类">
            {{ dash(detailRow.categoryName) }}
          </n-descriptions-item>
          <n-descriptions-item
            v-if="detailRow.remark"
            label="备注"
          >
            {{ detailRow.remark }}
          </n-descriptions-item>
          <n-descriptions-item label="建档时间">
            {{ detailRow.createdAt }}
          </n-descriptions-item>
        </n-descriptions>

        <h5 class="mt-[16px] mb-[8px] text-[15px] font-semibold">
          价格
        </h5>
        <n-descriptions
          size="small"
          :column="canSeeCost ? 2 : 1"
          label-placement="left"
          bordered
        >
          <n-descriptions-item label="销售价">
            {{ money(detailRow.salePrice) }}
          </n-descriptions-item>
          <n-descriptions-item
            v-if="canSeeCost"
            label="进货价"
          >
            {{ money(detailRow.purchasePrice) }}
          </n-descriptions-item>
          <!-- 近 30 天成交（数量加权、折后价）：标价实价两张皮的纠偏信号，纯展示不催改价 -->
          <n-descriptions-item label="近30天成交">
            <template v-if="saleAvg?.avgUnitPrice != null && deviationText">
              <span class="tabular-nums">{{ money(saleAvg.avgUnitPrice) }}</span>
              <span class="ml-[6px] text-black/45">（{{ deviationText }} · {{ Number(saleAvg.qty) }} {{ detailRow.unitName }}）</span>
            </template>
            <template v-else>
              <span class="text-black/45">近 30 天无成交</span>
            </template>
          </n-descriptions-item>
        </n-descriptions>

        <!-- 价格变动时间线（最近记录倒序；from 为 null = 建档首行） -->
        <h5 class="mt-[16px] mb-[8px] text-[15px] font-semibold">
          价格变动
        </h5>
        <div
          v-if="history?.list.length"
          class="flex flex-col gap-[6px] rounded-[6px] border border-black/10 px-[12px] py-[10px]"
        >
          <div
            v-for="row in history.list"
            :key="row.id"
            class="flex items-center gap-[8px] text-[13px]"
          >
            <span class="whitespace-nowrap text-black/45">{{ row.createdAt }}</span>
            <span class="whitespace-nowrap text-black/45">{{ row.username ?? '—' }}</span>
            <n-tag
              size="small"
              :bordered="false"
              :type="row.target === 'sale' ? 'success' : 'warning'"
            >
              {{ PRICE_TARGET_NAMES[row.target] }}
            </n-tag>
            <span class="tabular-nums">
              {{ row.fromPrice ?? '建档' }} → {{ row.toPrice }}
            </span>
          </div>
        </div>
        <div
          v-else
          class="rounded-[6px] border border-black/10 px-[12px] py-[10px] text-[13px] text-black/45"
        >
          暂无变动记录
        </div>

        <h5 class="mt-[16px] mb-[8px] text-[15px] font-semibold">
          库存
        </h5>
        <n-descriptions
          size="small"
          :column="2"
          label-placement="left"
          bordered
        >
          <n-descriptions-item label="当前库存">
            {{ detailRow.qty ?? '0' }}
          </n-descriptions-item>
          <n-descriptions-item label="库存下限">
            {{ detailRow.minStock ?? '—' }}
          </n-descriptions-item>
          <n-descriptions-item label="库存上限">
            {{ detailRow.maxStock ?? '—' }}
          </n-descriptions-item>
        </n-descriptions>

        <template v-if="canSeeCost">
          <h5 class="mt-[16px] mb-[8px] text-[15px] font-semibold">
            采购信息
          </h5>
          <n-descriptions
            size="small"
            :column="2"
            label-placement="left"
            bordered
          >
            <n-descriptions-item label="移动均价">
              {{ money(detailRow.avgCost) }}
            </n-descriptions-item>
            <n-descriptions-item label="最近进价">
              {{ money(detailRow.lastCostPrice) }}
            </n-descriptions-item>
            <n-descriptions-item label="最近入库">
              {{ dash(detailRow.lastPurchaseDate) }}
            </n-descriptions-item>
            <n-descriptions-item label="默认供应商">
              {{ dash(detailRow.defaultSupplierName) }}
            </n-descriptions-item>
          </n-descriptions>
        </template>
      </template>
      <template #footer>
        <div class="flex justify-end gap-[8px]">
          <n-button @click="emit('close')">
            关闭
          </n-button>
          <n-button
            v-if="detailRow"
            type="primary"
            @click="emit('edit', detailRow)"
          >
            编辑
          </n-button>
        </div>
      </template>
    </n-drawer-content>
  </n-drawer>
</template>
