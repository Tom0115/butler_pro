<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { NButton, NCheckbox, NInput, NPagination } from 'naive-ui';
import { PRICE_RISK_MULTIPLIER, isValidPriceText } from '@butler/api-contracts';
import type {
  ProductBatchPriceOverrideItemDto,
  ProductBatchPricePlanDto,
  ProductBatchPriceRowDto,
} from '@butler/api-contracts';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import { productApi } from '@/api/product';
import { usePermission } from '@/composables/use-permission';

defineOptions({ name: 'PricePreviewTable' });

/**
 * 批量改价预览表（向导 Step 3）：服务端同源计算的全范围汇总 + 可编辑明细——
 * 新价列手填/微调即 override（与规则计算值相同则自动回落规则语义），
 * 空串 = 该行该字段不改。搜索定位 / 只看有变动；防呆（新价 ≥ 现价 10 倍）须勾选
 * "我已核对"才放行执行。规则算出非法价的行由服务端 invalid 拦截（本地格式非法同拦）。
 */
const props = defineProps<{ plan: ProductBatchPricePlanDto; executing: boolean }>();
const emit = defineEmits<{
  execute: [overrides: ProductBatchPriceOverrideItemDto[]];
  back: [];
}>();

const { has } = usePermission();
const canPurchase = has('product.cost');

const PAGE_SIZE = 20;
const page = ref(1);
const keyword = ref('');
const changedOnly = ref(false);

// 逐行覆盖：id → 手填值（sale/purchase 空串 = 不改该字段；值与规则计算相同时丢掉回落规则）
const overrides = reactive(new Map<number, { sale?: string; purchase?: string }>());
const riskConfirmed = ref(false);

function serializeOverrides(): ProductBatchPriceOverrideItemDto[] {
  return [...overrides.entries()].flatMap(([id, v]) => {
    const item = {
      id,
      ...(v.sale ? { salePrice: v.sale } : {}),
      ...(v.purchase ? { purchasePrice: v.purchase } : {}),
    };
    return 'salePrice' in item || 'purchasePrice' in item ? [item] : [];
  });
}

const { data, isFetching } = useQuery({
  queryKey: ['product', 'batch-price-preview', props.plan, page, keyword, changedOnly],
  queryFn: () =>
    productApi.productBatchPricePreview({
      ...props.plan,
      overrides: serializeOverrides(),
      page: page.value,
      pageSize: PAGE_SIZE,
      keyword: keyword.value || undefined,
      changedOnly: changedOnly.value,
    }),
  placeholderData: (prev) => prev,
});

// override 变更后汇总/防呆为规则口径（执行时服务端按最终 overrides 重算，结果以回执为准）

function fieldModel(row: ProductBatchPriceRowDto, target: 'sale' | 'purchase'): string {
  const ov = overrides.get(row.id);
  const v = target === 'sale' ? ov?.sale : ov?.purchase;
  if (v !== undefined) return v;
  return (target === 'sale' ? row.saleTo : row.purchaseTo) ?? '';
}

function setField(row: ProductBatchPriceRowDto, target: 'sale' | 'purchase', v: string) {
  const cur = { ...(overrides.get(row.id) ?? {}) };
  cur[target] = v;
  const ruleTo = (target === 'sale' ? row.saleTo : row.purchaseTo) ?? '';
  // 空串 = 不改；与规则计算值相同 = 回落规则语义（不作为 override 上送）
  if (v === '' || v === ruleTo) delete cur[target];
  if (!cur.sale && !cur.purchase) overrides.delete(row.id);
  else overrides.set(row.id, cur);
}

function fieldInvalid(row: ProductBatchPriceRowDto, target: 'sale' | 'purchase'): boolean {
  const v = fieldModel(row, target);
  return v !== '' && !isValidPriceText(v);
}

const localInvalid = computed(
  () =>
    data.value?.list.filter(
      (r) => fieldInvalid(r, 'sale') || (canPurchase && fieldInvalid(r, 'purchase')),
    ).length ?? 0,
);

// 趋势标（红涨绿跌；现价为空 = "新"）
function trend(row: ProductBatchPriceRowDto, target: 'sale' | 'purchase'): string {
  const v = fieldModel(row, target);
  if (!v) return '';
  const from = target === 'sale' ? row.saleFrom : row.purchaseFrom;
  if (from == null) return '新';
  return Number(v) > Number(from) ? '↑' : Number(v) < Number(from) ? '↓' : '';
}

function targetSummaryText(
  name: string,
  s: { up: number; down: number; skipped: number } | null | undefined,
): string {
  if (s == null) return `${name}未调整`;
  return `${name}${s.up} 涨 / ${s.down} 跌${s.skipped ? ` / ${s.skipped} 跳过` : ''}`;
}

const canExecute = computed(() => {
  const d = data.value;
  if (!d) return false;
  if (d.invalid.length || localInvalid.value) return false;
  if (!d.summary.changedRows && !overrides.size) return false;
  if (d.summary.riskyRows && !riskConfirmed.value) return false;
  return true;
});

function onExecute() {
  emit('execute', serializeOverrides());
}
</script>

<template>
  <div class="flex flex-col gap-[12px]">
    <!-- 汇总条（全范围口径） -->
    <div class="flex flex-wrap items-center gap-x-[16px] rounded-[6px] bg-black/[0.03] px-[12px] py-[8px] text-[13px]">
      <span>范围 {{ data?.summary.total ?? '…' }}</span>
      <span class="text-black/45">|</span>
      <span>{{ targetSummaryText('售价 ', data?.summary.sale) }}</span>
      <template v-if="canPurchase">
        <span class="text-black/45">|</span>
        <span>{{ targetSummaryText('进货价 ', data?.summary.purchase) }}</span>
      </template>
      <span class="text-black/45">|</span>
      <span>{{ data?.summary.changedRows ?? 0 }} 行有变动</span>
    </div>

    <!-- 过滤工具行 -->
    <div class="flex flex-wrap items-center justify-between gap-[8px]">
      <n-input
        v-model:value="keyword"
        size="small"
        clearable
        placeholder="搜索编码 / 名称定位商品"
        class="w-[240px]"
        @update:value="page = 1"
      />
      <n-checkbox v-model:checked="changedOnly" size="small" @update:checked="page = 1">
        只看有变动的行
      </n-checkbox>
    </div>

    <!-- 可编辑预览表 -->
    <div class="overflow-auto rounded-[6px] border border-black/10" style="max-height: 46vh">
      <table class="w-full border-collapse text-[13px]">
        <thead class="sticky top-0 z-[1] bg-white">
          <tr class="text-left text-black/45">
            <th class="border-b border-black/10 px-[8px] py-[6px] font-normal">编码</th>
            <th class="border-b border-black/10 px-[8px] py-[6px] font-normal">名称</th>
            <th class="border-b border-black/10 px-[8px] py-[6px] text-right font-normal">售价现价</th>
            <th class="border-b border-black/10 px-[8px] py-[6px] font-normal">售价新价</th>
            <template v-if="canPurchase">
              <th class="border-b border-black/10 px-[8px] py-[6px] text-right font-normal">进货现价</th>
              <th class="border-b border-black/10 px-[8px] py-[6px] font-normal">进货新价</th>
            </template>
          </tr>
        </thead>
        <tbody>
          <tr v-if="isFetching && !data" class="text-black/45">
            <td :colspan="canPurchase ? 6 : 4" class="px-[10px] py-[24px] text-center">正在计算预览…</td>
          </tr>
          <tr v-else-if="!data?.list.length">
            <td :colspan="canPurchase ? 6 : 4" class="px-[10px] py-[24px] text-center text-black/45">
              无匹配行{{ changedOnly ? '（当前过滤下没有变动）' : '' }}
            </td>
          </tr>
          <tr v-for="row in data?.list ?? []" :key="row.id">
            <td class="whitespace-nowrap px-[8px] py-[3px] text-black/55">{{ row.code }}</td>
            <td class="whitespace-nowrap px-[8px] py-[3px]">{{ row.name }}</td>
            <td class="px-[8px] py-[3px] text-right tabular-nums text-black/70">{{ row.saleFrom }}</td>
            <td class="px-[6px] py-[2px]">
              <div
                class="flex items-center gap-[4px]"
                :class="fieldInvalid(row, 'sale') ? 'rounded-[3px] outline outline-1 outline-red-500' : ''"
              >
                <money-input
                  :model-value="fieldModel(row, 'sale')"
                  size="small"
                  class="w-[100px]"
                  placeholder="不改"
                  min="0.01"
                  @update:model-value="(v: string) => setField(row, 'sale', v)"
                />
                <span
                  v-if="trend(row, 'sale')"
                  class="w-[14px] text-[12px]"
                  :class="trend(row, 'sale') === '↑' ? 'text-red-500' : trend(row, 'sale') === '↓' ? 'text-green-600' : 'text-black/40'"
                >{{ trend(row, 'sale') }}</span>
              </div>
            </td>
            <template v-if="canPurchase">
              <td class="px-[8px] py-[3px] text-right tabular-nums text-black/70">
                {{ row.purchaseFrom ?? '未设置' }}
              </td>
              <td class="px-[6px] py-[2px]">
                <div
                  v-if="row.purchaseSkipReason"
                  class="px-[6px] py-[4px] text-[12px] text-black/40"
                  :title="row.purchaseSkipReason"
                >
                  {{ row.purchaseSkipReason }}
                </div>
                <div
                  v-else
                  class="flex items-center gap-[4px]"
                  :class="fieldInvalid(row, 'purchase') ? 'rounded-[3px] outline outline-1 outline-red-500' : ''"
                >
                  <money-input
                    :model-value="fieldModel(row, 'purchase')"
                    size="small"
                    class="w-[100px]"
                    placeholder="不改"
                    min="0.01"
                    @update:model-value="(v: string) => setField(row, 'purchase', v)"
                  />
                  <span
                    v-if="trend(row, 'purchase')"
                    class="w-[14px] text-[12px]"
                    :class="trend(row, 'purchase') === '↑' ? 'text-red-500' : trend(row, 'purchase') === '↓' ? 'text-green-600' : 'text-black/40'"
                  >{{ trend(row, 'purchase') }}</span>
                </div>
              </td>
            </template>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="flex items-center justify-between">
      <n-pagination
        :page="page"
        :page-size="PAGE_SIZE"
        :item-count="data?.total ?? 0"
        size="small"
        @update:page="page = $event"
      />
      <span class="text-[12px] text-black/40">留空 = 不修改该行该字段；改动即覆盖规则计算值</span>
    </div>

    <!-- 规则计算非法：整批拦（服务端口径） -->
    <div v-if="data?.invalid.length" class="rounded-[6px] bg-red-50 px-[12px] py-[8px] text-[13px] text-red-600">
      {{ data.invalid.length }} 行按规则计算价格非法（{{ data.invalid[0] }}{{ data.invalid.length > 1 ? ' 等' : '' }}），
      请返回调整规则或取整后重试
    </div>

    <!-- 防呆：疑似异常价（新价 ≥ 现价 10 倍）须人工确认 -->
    <div
      v-if="data?.summary.riskyRows"
      class="flex flex-wrap items-center gap-x-[12px] gap-y-[6px] rounded-[6px] bg-orange-50 px-[12px] py-[8px] text-[13px] text-orange-600"
    >
      <span>
        ⚠ {{ data.summary.riskyRows }} 行新价达现价 {{ PRICE_RISK_MULTIPLIER }} 倍以上，疑似多敲一位数字，
        请在明细中核对
      </span>
      <n-checkbox v-model:checked="riskConfirmed" size="small">我已核对无误</n-checkbox>
    </div>

    <div class="flex items-center justify-between">
      <n-button :disabled="executing" @click="emit('back')">← 上一步</n-button>
      <n-button type="primary" :loading="executing" :disabled="!canExecute" @click="onExecute">
        确认执行{{ data?.summary.changedRows ? `（${data.summary.changedRows} 行）` : '' }}
      </n-button>
    </div>
  </div>
</template>
