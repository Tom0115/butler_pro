<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import {
  NButton,
  NModal,
  NRadioButton,
  NRadioGroup,
  NSelect,
  NStep,
  NSteps,
  NSwitch,
} from 'naive-ui';
import {
  BATCH_PRICE_FILTER_MAX,
  PRICE_ADJUST_MODE_NAMES,
  PRICE_ROUNDING_NAMES,
  adjustPrice,
  isValidPriceText,
} from '@butler/api-contracts';
import type {
  PriceAdjustMode,
  PriceRounding,
  ProductBatchPriceFilterDto,
  ProductBatchPriceOverrideItemDto,
  ProductBatchPricePlanDto,
  ProductBatchPriceResult,
  ProductDto,
} from '@butler/api-contracts';
import MoneyInput from '@/components/ui/MoneyInput.vue';
import { productApi } from '@/api/product';
import { dialog } from '@/api/toast';
import { usePermission } from '@/composables/use-permission';
import PricePreviewTable from './PricePreviewTable.vue';

defineOptions({ name: 'BatchPriceModal' });

/**
 * 批量改价向导（REQUIREMENTS 3.1，2026-09-23 二次重构）：圈范围 → 定规则 → 预览确认 → 执行回执。
 * - 范围 = 勾选行或当前筛选（filter 口径与列表同源，服务端限 5000）；规则进协议由服务端
 *   同源计算（预览即结果），售价/进货价一个事务原子生效
 * - 两张规则卡全关 = 逐行手填模式（仅勾选范围可用），手填在预览表内完成（override）
 * - 进货价卡/列仅 product.cost 可见；关modal时未执行的配置二次确认防误丢
 */
const props = defineProps<{
  show: boolean;
  selectedRows: ProductDto[];
  filter: ProductBatchPriceFilterDto;
  filterTotal: number;
  sampleRow?: ProductDto;
}>();
const emit = defineEmits<{ 'update:show': [v: boolean]; success: [] }>();

const { has } = usePermission();
const canPurchase = has('product.cost');

type Step = 'scope' | 'rule' | 'preview' | 'result';
const step = ref<Step>('scope');
const stepIndex = computed(() => (step.value === 'scope' ? 1 : step.value === 'rule' ? 2 : 3));

// ---------------- Step 1：圈范围 ----------------

const scopeKind = ref<'ids' | 'filter'>('ids');
const idsAvailable = computed(() => props.selectedRows.length > 0);
const filterAvailable = computed(
  () => props.filterTotal > 0 && props.filterTotal <= BATCH_PRICE_FILTER_MAX,
);
const scopeOk = computed(() => (scopeKind.value === 'ids' ? idsAvailable.value : filterAvailable.value));

const filterSummary = computed(() => {
  const parts: string[] = [];
  if (props.filter.keywords) parts.push(`关键词「${props.filter.keywords}」`);
  if (props.filter.uncategorized) parts.push('未分类');
  else if (props.filter.categoryId != null) parts.push('指定分类（含子分类）');
  if (props.filter.brandId != null) parts.push('指定品牌');
  if (props.filter.stock === 'in') parts.push('有库存');
  if (props.filter.stock === 'zero') parts.push('零库存');
  if (props.filter.status) parts.push(props.filter.status === 'enabled' ? '仅启用' : '仅停用');
  return parts.length ? parts.join(' · ') : '全部商品（当前无筛选条件）';
});

// ---------------- Step 2：定规则 ----------------

interface RuleForm {
  mode: PriceAdjustMode;
  sign: '+' | '-';
  value: string;
  rounding: PriceRounding;
}

const saleOn = ref(true);
const saleForm = reactive<RuleForm>({ mode: 'percent', sign: '+', value: '', rounding: 'none' });
const purchaseOn = ref(false);
const purchaseForm = reactive<RuleForm>({ mode: 'percent', sign: '+', value: '', rounding: 'none' });

const modeOptions = Object.entries(PRICE_ADJUST_MODE_NAMES) as Array<[PriceAdjustMode, string]>;
const roundingOptions = Object.entries(PRICE_ROUNDING_NAMES).map(([value, label]) => ({
  value,
  label,
}));

watch(
  () => props.show,
  (v) => {
    if (v) {
      step.value = 'scope';
      scopeKind.value = idsAvailable.value ? 'ids' : 'filter';
      saleOn.value = true;
      purchaseOn.value = false;
      saleForm.mode = 'percent';
      saleForm.sign = '+';
      saleForm.value = '';
      saleForm.rounding = 'none';
      purchaseForm.mode = 'percent';
      purchaseForm.sign = '+';
      purchaseForm.value = '';
      purchaseForm.rounding = 'none';
    }
  },
);

function toRule(f: RuleForm) {
  return { mode: f.mode, sign: f.sign, value: f.value, rounding: f.rounding };
}

function ruleValueOk(on: boolean, f: RuleForm): boolean {
  return !on || (f.value !== '' && isValidPriceText(f.value));
}

const anyRuleOn = computed(() => saleOn.value || (canPurchase && purchaseOn.value));
const ruleOk = computed(() => {
  if (!ruleValueOk(saleOn.value, saleForm) || !ruleValueOk(purchaseOn.value, purchaseForm)) {
    return false;
  }
  // 规则全关 = 逐行手填模式，只在勾选范围可用（筛选范围行集在预览表里看不全，不适合手填）
  return anyRuleOn.value || scopeKind.value === 'ids';
});

// 示例行：用范围首个商品的现价实时演算，规则对不对一眼可见
function sampleText(on: boolean, f: RuleForm, price: string | null | undefined): string {
  if (!on || price == null || f.value === '' || !isValidPriceText(f.value)) return '';
  try {
    return `示例：${props.sampleRow?.code ?? ''} ${props.sampleRow?.name ?? ''} ${price} → ${adjustPrice(price, toRule(f))}`;
  } catch {
    return '';
  }
}
const saleSample = computed(() => sampleText(saleOn.value, saleForm, props.sampleRow?.salePrice));
const purchaseSample = computed(() =>
  sampleText(purchaseOn.value, purchaseForm, props.sampleRow?.purchasePrice),
);

// ---------------- Step 3：预览确认（表内手填 override，执行按钮也在表内） ----------------

const previewKey = ref(0);

const planBody = computed<ProductBatchPricePlanDto>(() => ({
  scope:
    scopeKind.value === 'ids'
      ? { kind: 'ids', ids: props.selectedRows.map((r) => r.id) }
      : { kind: 'filter', filter: props.filter },
  saleRule: saleOn.value ? toRule(saleForm) : null,
  purchaseRule: canPurchase && purchaseOn.value ? toRule(purchaseForm) : null,
  overrides: [],
}));

const executing = ref(false);
const result = ref<ProductBatchPriceResult | null>(null);

async function onExecute(overrides: ProductBatchPriceOverrideItemDto[]) {
  executing.value = true;
  try {
    result.value = await productApi.productBatchPriceExecute({ ...planBody.value, overrides });
    step.value = 'result';
    emit('success');
  } catch {
    // 失败由全局拦截器 toast，留在预览步不丢已填内容
  } finally {
    executing.value = false;
  }
}

// ---------------- 关闭拦截（配置未执行不静默丢弃） ----------------

function requestClose() {
  if (step.value === 'result' || step.value === 'scope') {
    emit('update:show', false);
    return;
  }
  dialog.warning({
    title: '放弃改价',
    content: '已配置的范围与规则尚未执行，确定关闭？',
    positiveText: '放弃并关闭',
    negativeText: '继续编辑',
    onPositiveClick: () => emit('update:show', false),
  });
}

const footerHint = computed(() => {
  if (step.value === 'scope') return '范围二选一：勾选的行适合零散改价，当前筛选适合整分类/整品牌统一调价';
  if (step.value === 'rule') {
    if (!anyRuleOn.value) return '未配置规则：下一步进入逐行手填（仅勾选范围可用）';
    return '规则由服务端按提交时刻现价计算，预览页可再逐行微调';
  }
  return '';
});
</script>

<template>
  <n-modal
    :show="show"
    :mask-closable="false"
    preset="card"
    title="批量改价"
    style="width: 1000px; max-width: 96vw"
    @update:show="() => requestClose()"
  >
    <n-steps v-if="step !== 'result'" :current="stepIndex" size="small" class="mb-[24px]">
      <n-step title="圈范围" />
      <n-step title="定规则" />
      <n-step title="预览确认" />
    </n-steps>

    <!-- Step 1：范围两卡 -->
    <div v-if="step === 'scope'" class="flex flex-col gap-[16px]">
      <div class="grid grid-cols-2 gap-[16px]">
        <div
          class="cursor-pointer rounded-[8px] border p-[16px] transition-colors"
          :class="[
            scopeKind === 'ids' ? 'border-[#1677ff] bg-[rgba(22,119,255,0.04)]' : 'border-black/10',
            idsAvailable ? '' : 'cursor-not-allowed opacity-50',
          ]"
          @click="idsAvailable && (scopeKind = 'ids')"
        >
          <div class="flex items-baseline gap-[8px]">
            <span class="text-[15px] font-medium">勾选的商品</span>
            <span class="text-[24px] font-semibold tabular-nums">{{ selectedRows.length }}</span>
          </div>
          <div class="mt-[8px] text-[13px] text-black/45">
            从列表勾选带入，适合零散挑几样改价；支持逐行手填{{ idsAvailable ? '' : '（尚未勾选商品）' }}
          </div>
        </div>
        <div
          class="cursor-pointer rounded-[8px] border p-[16px] transition-colors"
          :class="[
            scopeKind === 'filter' ? 'border-[#1677ff] bg-[rgba(22,119,255,0.04)]' : 'border-black/10',
            filterAvailable ? '' : 'cursor-not-allowed opacity-50',
          ]"
          @click="filterAvailable && (scopeKind = 'filter')"
        >
          <div class="flex items-baseline gap-[8px]">
            <span class="text-[15px] font-medium">当前筛选结果</span>
            <span class="text-[24px] font-semibold tabular-nums">{{ filterTotal }}</span>
          </div>
          <div class="mt-[8px] text-[13px] text-black/45">
            适合整分类 / 整品牌统一调价{{
              filterAvailable
                ? `（单次上限 ${BATCH_PRICE_FILTER_MAX} 个）`
                : filterTotal > BATCH_PRICE_FILTER_MAX
                  ? '（超过单次 5000 上限，请先收窄筛选条件）'
                  : '（当前筛选无结果）'
            }}
          </div>
        </div>
      </div>
      <div v-if="scopeKind === 'filter'" class="rounded-[6px] bg-black/[0.03] px-[12px] py-[8px] text-[13px] text-black/65">
        条件：{{ filterSummary }}
      </div>
    </div>

    <!-- Step 2：规则两卡 -->
    <div v-else-if="step === 'rule'" class="flex max-h-[60vh] flex-col gap-[16px] overflow-auto pr-[4px]">
      <div class="rounded-[8px] border p-[16px]" :class="saleOn ? 'border-[#1677ff]' : 'border-black/10'">
        <div class="flex items-center justify-between">
          <span class="text-[15px] font-medium">售价</span>
          <n-switch v-model:value="saleOn" size="small" />
        </div>
        <template v-if="saleOn">
          <div class="mt-[12px] flex flex-wrap items-center gap-x-[16px] gap-y-[10px]">
            <span class="w-[60px] text-right text-[13px] text-black/65">调整方式</span>
            <n-radio-group v-model:value="saleForm.mode" size="small">
              <n-radio-button v-for="[value, label] in modeOptions" :key="value" :value="value" :label="label" />
            </n-radio-group>
          </div>
          <div v-if="saleForm.mode !== 'set'" class="mt-[10px] flex flex-wrap items-center gap-x-[16px] gap-y-[10px]">
            <span class="w-[60px] text-right text-[13px] text-black/65">方向</span>
            <n-radio-group v-model:value="saleForm.sign" size="small">
              <n-radio-button value="+" label="上调" />
              <n-radio-button value="-" label="下调" />
            </n-radio-group>
          </div>
          <div class="mt-[10px] flex flex-wrap items-center gap-x-[16px] gap-y-[10px]">
            <span class="w-[60px] text-right text-[13px] text-black/65">数值</span>
            <money-input v-model="saleForm.value" size="small" class="w-[140px]" placeholder="数值" min="0.01" />
            <span class="text-[13px] text-black/65">{{ saleForm.mode === 'percent' ? '%' : '元' }}</span>
          </div>
          <div class="mt-[10px] flex flex-wrap items-center gap-x-[16px] gap-y-[10px]">
            <span class="w-[60px] text-right text-[13px] text-black/65">取整</span>
            <n-select v-model:value="saleForm.rounding" :options="roundingOptions" size="small" class="w-[150px]" />
          </div>
          <div v-if="saleSample" class="mt-[10px] text-[12px] text-black/45">{{ saleSample }}</div>
        </template>
      </div>

      <div
        v-if="canPurchase"
        class="rounded-[8px] border p-[16px]"
        :class="purchaseOn ? 'border-[#1677ff]' : 'border-black/10'"
      >
        <div class="flex items-center justify-between">
          <span class="text-[15px] font-medium">进货价</span>
          <n-switch v-model:value="purchaseOn" size="small" />
        </div>
        <template v-if="purchaseOn">
          <div class="mt-[12px] flex flex-wrap items-center gap-x-[16px] gap-y-[10px]">
            <span class="w-[60px] text-right text-[13px] text-black/65">调整方式</span>
            <n-radio-group v-model:value="purchaseForm.mode" size="small">
              <n-radio-button v-for="[value, label] in modeOptions" :key="value" :value="value" :label="label" />
            </n-radio-group>
          </div>
          <div v-if="purchaseForm.mode !== 'set'" class="mt-[10px] flex flex-wrap items-center gap-x-[16px] gap-y-[10px]">
            <span class="w-[60px] text-right text-[13px] text-black/65">方向</span>
            <n-radio-group v-model:value="purchaseForm.sign" size="small">
              <n-radio-button value="+" label="上调" />
              <n-radio-button value="-" label="下调" />
            </n-radio-group>
          </div>
          <div class="mt-[10px] flex flex-wrap items-center gap-x-[16px] gap-y-[10px]">
            <span class="w-[60px] text-right text-[13px] text-black/65">数值</span>
            <money-input v-model="purchaseForm.value" size="small" class="w-[140px]" placeholder="数值" min="0.01" />
            <span class="text-[13px] text-black/65">{{ purchaseForm.mode === 'percent' ? '%' : '元' }}</span>
          </div>
          <div class="mt-[10px] flex flex-wrap items-center gap-x-[16px] gap-y-[10px]">
            <span class="w-[60px] text-right text-[13px] text-black/65">取整</span>
            <n-select v-model:value="purchaseForm.rounding" :options="roundingOptions" size="small" class="w-[150px]" />
          </div>
          <div v-if="purchaseSample" class="mt-[10px] text-[12px] text-black/45">{{ purchaseSample }}</div>
        </template>
      </div>
    </div>

    <!-- Step 3：预览确认（key 递增 = 规则变更后重进强制重拉） -->
    <price-preview-table
      v-else-if="step === 'preview'"
      :key="previewKey"
      :plan="planBody"
      :executing="executing"
      @execute="onExecute"
      @back="step = 'rule'"
    />

    <!-- 结果回执 -->
    <div v-else class="flex flex-col gap-[12px]">
      <div class="text-[15px]">
        <span class="font-medium">已修改 {{ result?.updated ?? 0 }} 个商品</span>
        <span class="ml-[12px] text-[13px] text-black/55">
          售价 {{ result?.saleUpdated ?? 0 }} · 进货价 {{ result?.purchaseUpdated ?? 0 }}，列表已刷新
        </span>
      </div>
      <div v-if="result?.skipped.length" class="flex flex-col gap-[4px]">
        <span class="text-[13px] text-black/55">跳过 {{ result.skipped.length }} 个：</span>
        <div class="max-h-[240px] overflow-auto rounded-[6px] border border-black/10">
          <table class="w-full border-collapse text-[13px]">
            <tbody>
              <tr v-for="s in result.skipped" :key="s.id" class="border-b border-black/5 last:border-b-0">
                <td class="px-[10px] py-[5px] text-black/55">{{ s.name }}</td>
                <td class="px-[10px] py-[5px] text-black/45">#{{ s.id }}</td>
                <td class="px-[10px] py-[5px]">{{ s.reason }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <template #footer>
      <div class="flex items-center justify-between">
        <span class="text-[13px] text-black/55">{{ footerHint }}</span>
        <div class="flex gap-[8px]">
          <n-button v-if="step === 'rule'" @click="step = 'scope'">上一步</n-button>
          <n-button v-if="step === 'scope'" :disabled="!scopeOk" type="primary" @click="step = 'rule'">
            下一步
          </n-button>
          <n-button
            v-if="step === 'rule'"
            :disabled="!ruleOk"
            type="primary"
            @click="previewKey++; step = 'preview'"
          >
            下一步
          </n-button>
          <n-button v-if="step === 'result'" type="primary" @click="emit('update:show', false)">
            完成
          </n-button>
        </div>
      </div>
    </template>
  </n-modal>
</template>
