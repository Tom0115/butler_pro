<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { NButton, NDrawer, NDrawerContent, NSelect } from 'naive-ui';
import { adjustPrice, isValidPriceText } from '@butler/api-contracts';
import type { ProductBatchPriceResult, ProductDto } from '@butler/api-contracts';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import { productApi } from '@/api/product';
import { toastSuccess, toastWarning } from '@/api/toast';
import { usePermission } from '@/composables/use-permission';

defineOptions({ name: 'BatchPriceDrawer' });

/**
 * 批量改价编辑表（REQUIREMENTS 3.1，2026-09-23）：勾选商品逐行各改各的价——
 * 售价/进货价两列并排（进货价列仅 product.cost 可见，与后端双端点分权对应）；
 * 顶部"统一设价/加减/百分比"为快捷填充（money-core adjustPrice 同源计算），刷完可逐行微调；
 * 只提交有改动的行（脏行 = 数值与现价不同），逐格校验（> 0）拦截非法提交；
 * 保存 = 售价/进货价各一个请求并行，失败走全局错误 toast 且抽屉保持已填内容。
 */
const props = defineProps<{ show: boolean; rows: ProductDto[] }>();
const emit = defineEmits<{ 'update:show': [v: boolean]; success: [] }>();

const { has } = usePermission();
const canPurchase = has('product.cost');

// 逐行新价：id → 文本；空串 = 未改动（reactive Map 的 set/clear 天然触发依赖更新）
const newSale = reactive(new Map<number, string>());
const newPurchase = reactive(new Map<number, string>());

// ---------------- 快捷填充（作用于整列，之后逐行微调） ----------------

const fillTarget = ref<'sale' | 'purchase'>('sale');
const fillMode = ref<'set' | 'offset' | 'percent'>('percent');
const fillSign = ref<'+' | '-'>('+');
const fillValue = ref('');

const fillTargetOptions = computed(() => [
  { label: '售价列', value: 'sale' },
  ...(canPurchase ? [{ label: '进货价列', value: 'purchase' as const }] : []),
]);
const fillModeOptions = [
  { label: '统一设价', value: 'set' as const },
  { label: '加减', value: 'offset' as const },
  { label: '百分比', value: 'percent' as const },
];

watch(
  () => props.show,
  (v) => {
    if (v) {
      newSale.clear();
      newPurchase.clear();
      fillValue.value = '';
    }
  },
);

function applyFill() {
  if (!fillValue.value || Number(fillValue.value) <= 0) {
    toastWarning('请先填写填充值');
    return;
  }
  const map = fillTarget.value === 'sale' ? newSale : newPurchase;
  let filled = 0;
  for (const row of props.rows) {
    const base = fillTarget.value === 'sale' ? row.salePrice : row.purchasePrice;
    // 无基价（进货价未设置）不参与比例/加减填充；统一设价可直接赋值
    if (base == null && fillMode.value !== 'set') continue;
    try {
      map.set(
        row.id,
        adjustPrice(base ?? '0', { mode: fillMode.value, sign: fillSign.value, value: fillValue.value }),
      );
      filled++;
    } catch {
      // 计算超列宽上限的行跳过（留空由用户手工处理）
    }
  }
  toastSuccess(`已填充 ${filled} 行${fillTarget.value === 'sale' ? '售价' : '进货价'}，可逐行微调`);
}

// ---------------- 脏行与校验 ----------------

function valueOf(row: ProductDto, target: 'sale' | 'purchase'): string {
  return (target === 'sale' ? newSale : newPurchase).get(row.id) ?? '';
}

// 脏 = 值非空且与现价数值不同（"12.3" 与 "12.30" 视为未变；进货价未设置时任意值即脏）
function isDirty(row: ProductDto, target: 'sale' | 'purchase'): boolean {
  const v = valueOf(row, target);
  if (!v) return false;
  const cur = target === 'sale' ? row.salePrice : row.purchasePrice;
  return cur == null || Number(v) !== Number(cur);
}

function isInvalid(row: ProductDto, target: 'sale' | 'purchase'): boolean {
  const v = valueOf(row, target);
  return v !== '' && !isValidPriceText(v);
}

const dirtySaleIds = computed(() => props.rows.filter((r) => isDirty(r, 'sale')).map((r) => r.id));
const dirtyPurchaseIds = computed(() =>
  props.rows.filter((r) => isDirty(r, 'purchase')).map((r) => r.id),
);
const invalidCount = computed(
  () =>
    props.rows.filter((r) => isInvalid(r, 'sale') || (canPurchase && isInvalid(r, 'purchase')))
      .length,
);
const dirtyCount = computed(() => dirtySaleIds.value.length + dirtyPurchaseIds.value.length);

// 新价方向标（红涨绿跌；无现价 = "新"）
function trendOf(row: ProductDto, target: 'sale' | 'purchase'): string {
  const v = valueOf(row, target);
  if (!v) return '';
  const cur = target === 'sale' ? row.salePrice : row.purchasePrice;
  if (cur == null) return '新';
  return Number(v) > Number(cur) ? '↑' : Number(v) < Number(cur) ? '↓' : '';
}

// ---------------- 提交 ----------------

const submitting = ref(false);

async function submit() {
  const saleItems = props.rows
    .filter((r) => isDirty(r, 'sale'))
    .map((r) => ({ id: r.id, price: valueOf(r, 'sale') }));
  const purchaseItems = canPurchase
    ? props.rows.filter((r) => isDirty(r, 'purchase')).map((r) => ({ id: r.id, price: valueOf(r, 'purchase') }))
    : [];
  if (!saleItems.length && !purchaseItems.length) {
    toastWarning('请先填写新价格');
    return;
  }
  submitting.value = true;
  // 售价/进货价各一个请求并行；失败分支由 axios 拦截器统一 toast，抽屉保持、已填内容不丢
  const tasks = [
    ...(saleItems.length
      ? [{ label: '售价', run: () => productApi.productBatchPriceSale({ items: saleItems }) }]
      : []),
    ...(purchaseItems.length
      ? [{ label: '进货价', run: () => productApi.productBatchPricePurchase({ items: purchaseItems }) }]
      : []),
  ];
  const settled = await Promise.allSettled(tasks.map((t) => t.run()));
  submitting.value = false;

  const parts: string[] = [];
  const skips: Array<{ name: string; reason: string }> = [];
  let failed = false;
  settled.forEach((r, i) => {
    if (r.status === 'rejected') {
      failed = true;
      return;
    }
    const value: ProductBatchPriceResult | undefined = r.value;
    if (!value) return;
    parts.push(`${tasks[i].label}已修改 ${value.updated} 个`);
    for (const s of value.skipped) skips.push({ name: s.name, reason: s.reason });
  });
  if (parts.length) toastSuccess(parts.join('，'));
  if (skips.length) {
    const names = skips.slice(0, 3).map((s) => s.name).join('、');
    toastWarning(`${names}${skips.length > 3 ? ` 等 ${skips.length} 个商品` : ''}未修改（${skips[0].reason}）`);
  }
  if (!failed) {
    emit('update:show', false);
    emit('success');
  }
}
</script>

<template>
  <n-drawer
    :show="show"
    :width="760"
    :mask-closable="false"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <n-drawer-content closable>
      <template #header>
        批量改价（已选 {{ rows.length }} 个商品）
      </template>

      <!-- 快捷填充：先整列刷一遍再逐行微调（统一设价无方向语义） -->
      <div class="mb-[12px] flex flex-wrap items-center gap-[8px]">
        <span class="whitespace-nowrap text-[13px] text-black/65">快捷填充</span>
        <n-select v-model:value="fillTarget" :options="fillTargetOptions" size="small" style="width: 108px" />
        <n-select
          v-model:value="fillMode"
          :options="fillModeOptions"
          size="small"
          style="width: 110px"
        />
        <n-button size="small" :disabled="fillMode === 'set'" @click="fillSign = fillSign === '+' ? '-' : '+'">
          {{ fillMode === 'set' ? '—' : fillSign === '+' ? '上涨' : '下调' }}
        </n-button>
        <money-input v-model="fillValue" size="small" class="w-[120px]" placeholder="数值" :min="'0.01'" />
        <n-button size="small" type="primary" secondary @click="applyFill">应用</n-button>
      </div>

      <!-- 编辑表：现价只读 + 新价输入；脏行淡底、非法格红框、红涨绿跌 -->
      <div class="overflow-auto" style="max-height: calc(100vh - 280px)">
        <table class="w-full border-collapse text-[13px]">
          <thead class="sticky top-0 z-[1] bg-white">
            <tr class="text-left text-black/45">
              <th class="border-b px-[8px] py-[6px] font-normal">编码</th>
              <th class="border-b px-[8px] py-[6px] font-normal">名称</th>
              <th class="border-b px-[8px] py-[6px] text-right font-normal">售价现价</th>
              <th class="border-b px-[8px] py-[6px] font-normal">售价新价</th>
              <th v-if="canPurchase" class="border-b px-[8px] py-[6px] text-right font-normal">进货现价</th>
              <th v-if="canPurchase" class="border-b px-[8px] py-[6px] font-normal">进货新价</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in rows"
              :key="row.id"
              :class="isDirty(row, 'sale') || isDirty(row, 'purchase') ? 'bg-[rgba(24,160,88,0.05)]' : ''"
            >
              <td class="whitespace-nowrap px-[8px] py-[3px] text-black/55">{{ row.code }}</td>
              <td class="whitespace-nowrap px-[8px] py-[3px]">{{ row.name }}</td>
              <td class="px-[8px] py-[3px] text-right tabular-nums text-black/70">{{ row.salePrice }}</td>
              <td class="px-[6px] py-[2px]">
                <div
                  class="flex items-center gap-[4px]"
                  :class="isInvalid(row, 'sale') ? 'rounded-[3px] outline outline-1 outline-red-500' : ''"
                >
                  <money-input
                    :model-value="newSale.get(row.id) ?? ''"
                    size="small"
                    class="w-[110px]"
                    placeholder="不改"
                    :min="'0.01'"
                    @update:model-value="(v: string) => newSale.set(row.id, v)"
                  />
                  <span
                    v-if="trendOf(row, 'sale')"
                    class="w-[14px] text-[12px]"
                    :class="trendOf(row, 'sale') === '↑' ? 'text-red-500' : trendOf(row, 'sale') === '↓' ? 'text-green-600' : 'text-black/40'"
                  >{{ trendOf(row, 'sale') }}</span>
                </div>
              </td>
              <template v-if="canPurchase">
                <td class="px-[8px] py-[3px] text-right tabular-nums text-black/70">
                  {{ row.purchasePrice ?? '未设置' }}
                </td>
                <td class="px-[6px] py-[2px]">
                  <div
                    class="flex items-center gap-[4px]"
                    :class="isInvalid(row, 'purchase') ? 'rounded-[3px] outline outline-1 outline-red-500' : ''"
                  >
                    <money-input
                      :model-value="newPurchase.get(row.id) ?? ''"
                      size="small"
                      class="w-[110px]"
                      placeholder="不改"
                      :min="'0.01'"
                      @update:model-value="(v: string) => newPurchase.set(row.id, v)"
                    />
                    <span
                      v-if="trendOf(row, 'purchase')"
                      class="w-[14px] text-[12px]"
                      :class="trendOf(row, 'purchase') === '↑' ? 'text-red-500' : trendOf(row, 'purchase') === '↓' ? 'text-green-600' : 'text-black/40'"
                    >{{ trendOf(row, 'purchase') }}</span>
                  </div>
                </td>
              </template>
            </tr>
          </tbody>
        </table>
      </div>

      <template #footer>
        <div class="flex items-center justify-between">
          <span class="text-[13px]" :class="invalidCount ? 'text-red-500' : 'text-black/65'">
            <template v-if="invalidCount">有 {{ invalidCount }} 个价格非法（须大于 0），请修正后保存</template>
            <template v-else-if="dirtyCount">
              将修改 {{ dirtySaleIds.length }} 个售价{{ canPurchase ? `、${dirtyPurchaseIds.length} 个进货价` : '' }}，保存后立即对新开单据生效
            </template>
            <template v-else>在"新价"列填入价格；留空 = 不修改</template>
          </span>
          <div class="flex gap-[8px]">
            <n-button :disabled="submitting" @click="emit('update:show', false)">取消</n-button>
            <n-button type="primary" :disabled="!dirtyCount || !!invalidCount" :loading="submitting" @click="submit">
              保存改价
            </n-button>
          </div>
        </div>
      </template>
    </n-drawer-content>
  </n-drawer>
</template>
