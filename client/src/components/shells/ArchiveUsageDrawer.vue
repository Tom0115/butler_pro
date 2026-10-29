<script setup lang="ts">
import { NDrawer, NDrawerContent, NTag } from 'naive-ui';
import type { UseQueryReturnType } from '@tanstack/vue-query';
import {
  PRODUCT_STATUS,
  PRODUCT_STATUS_NAMES,
  type ArchiveUsageResult,
  type ProductStatus,
} from '@butler/api-contracts';
import ProTable from '@/components/ui/pro-table/ProTable.vue';
import type { ProColumn } from '@/components/ui/pro-table';
import SearchInput from '@/components/ui/SearchInput.vue';
import { tagDisabled } from '@/styles/tokens';

/**
 * 档案引用明细抽屉（品牌/单位共用，2026-10-29 从 Brand.vue 抽出）。
 *
 * 列表点「商品数」打开，只读分页查看"这个档案被哪些商品引用"。两域差异只有标题名词与
 * 查询函数（useUsage 注入），表格列、状态渲染、分页与缓存键规则完全同形——各写一份
 * 必然漂移（坑 94：同一规则写两份必漂移）。
 *
 * 关掉抽屉不清 keyword/page：再次打开同一档案时应回到默认视野（watch show 复位），
 * 但关闭瞬间的刷新不会闪一下空表（placeholderData 保留上一页）。
 */
const props = defineProps<{
  show: boolean;
  /** 档案 id：null = 尚未打开过（查询 enabled 关闭） */
  id: number | null;
  /** 档案名（标题用） */
  name: string | null;
  /** 表格 caption（如「品牌引用商品」） */
  caption: string;
  /** 缓存/查询键前缀（如 master-data.brand）：列宽持久化与查询缓存按域隔离 */
  cacheKey: string;
  /** 域内注入的引用明细查询（id + 关键字 + 分页 → { list, total }） */
  useUsage: (
    id: Ref<number | null>,
    keyword: Ref<string>,
    page: Ref<number>,
    pageSize: Ref<number>,
  ) => UseQueryReturnType<ArchiveUsageResult, Error>;
}>();
const emit = defineEmits<{ 'update:show': [show: boolean] }>();

const visible = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
});

const keyword = ref('');
const page = ref(1);
const pageSize = ref(20);
const id = computed(() => props.id);

const { data, isFetching } = props.useUsage(id, keyword, page, pageSize);

// 关键字变化回到第 1 页（沿用列表页口径）
watch(keyword, () => {
  page.value = 1;
});
// 每次打开复位筛选与页码：抽屉复用同一实例，不复位会继承上一次档案的筛选词
watch(
  () => props.show,
  (v) => {
    if (!v) return;
    keyword.value = '';
    page.value = 1;
  },
);

const columns: ProColumn[] = [
  // 定宽列加 lockWidth：抽屉是滑入浮层，首启量宽发生在宽度还在动画中/字体未就绪时，
  // 量出来的偏窄会把「VF-0001」截成「VF-00…」（坑 70/68 的浮层版本）→ 直接退出量宽链
  { key: 'code', title: '编码', width: 160, lockWidth: true },
  { key: 'name', title: '商品名称', minWidth: 160 },
  { key: 'spec', title: '规格', width: 100, lockWidth: true, format: (row) => String(row.spec ?? '') },
  { key: 'status', title: '状态', width: 80, align: 'center', lockWidth: true, slot: 'usageStatus' },
];
</script>

<template>
  <n-drawer
    v-model:show="visible"
    width="680"
    placement="right"
  >
    <n-drawer-content
      :title="`${name ?? ''} · 引用商品（${data?.total ?? 0}）`"
      closable
    >
      <div class="mb-3 shrink-0">
        <search-input
          v-model:value="keyword"
          placeholder="编码 / 商品名称"
          :search-button="false"
          style="width: 280px"
        />
      </div>
      <!-- 列宽持久化键带 v2：品牌内联抽屉时代的旧键里存着旧列宽（编码列偏窄），
           沿用会把新声明的宽度盖掉 -->
      <pro-table
        v-model:page="page"
        v-model:page-size="pageSize"
        class="min-h-0 flex-1"
        row-key="id"
        :persistence-key="`${cacheKey}.usage.v2`"
        :caption="caption"
        remote
        :columns="columns"
        :data="data?.list ?? []"
        :loading="isFetching"
        :pagination="{ mode: 'remote', total: data?.total ?? 0 }"
      >
        <template #usageStatus="{ row }">
          <n-tag
            size="small"
            :bordered="false"
            :type="(row as { status: ProductStatus }).status === PRODUCT_STATUS.ENABLED ? 'success' : undefined"
            :color="(row as { status: ProductStatus }).status === PRODUCT_STATUS.ENABLED ? undefined : tagDisabled"
          >
            {{ PRODUCT_STATUS_NAMES[(row as { status: ProductStatus }).status] }}
          </n-tag>
        </template>
      </pro-table>
    </n-drawer-content>
  </n-drawer>
</template>
