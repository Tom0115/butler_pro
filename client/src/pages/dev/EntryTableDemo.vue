<script setup lang="ts">
import { computed, reactive } from 'vue';
import { NButton } from 'naive-ui';
import EntryTable from '@/components/ui/entry-table/EntryTable.vue';
import type { EntryColumn, EntryRow } from '@/components/ui/entry-table';
import { money } from '@/utils/format';

defineOptions({ name: 'DevEntryTable' });

/** 开发用演示页：迭代开单表格需求用（无菜单入口，URL 直达 /dev/entry-table） */

interface DemoRow extends EntryRow {
  name: string;
  spec: string;
  unit: string;
  qty: number | null;
  price: number | null;
  discount: number | null;
  remark: string;
}

const emptyRow = (): DemoRow => ({ name: '', spec: '', unit: '', qty: null, price: null, discount: null, remark: '' });
const rows = reactive<DemoRow[]>([emptyRow(), emptyRow(), emptyRow()]);

const columns: EntryColumn[] = [
  { key: 'name', label: '商品名称', width: 230, placeholder: '输入商品名称/规格/货号/条码' },
  { key: 'spec', label: '规格型号', width: 130 },
  { key: 'unit', label: '单位', width: 80 },
  { key: 'qty', label: '数量', width: 100, align: 'right' },
  { key: 'price', label: '单价', width: 100, align: 'right' },
  { key: 'discount', label: '折扣率', width: 90, align: 'right' },
  {
    key: 'priceAfter',
    label: '折扣价',
    width: 100,
    align: 'right',
    editable: false,
    format: (row) => {
      const r = row as DemoRow;
      return r.qty && r.price ? money((r.price * (r.discount ?? 100)) / 100) : '';
    },
  },
  {
    key: 'amount',
    label: '金额',
    width: 130,
    align: 'right',
    editable: false,
    format: (row) => {
      const r = row as DemoRow;
      return r.qty && r.price ? money((r.qty * r.price * (r.discount ?? 100)) / 100) : '';
    },
  },
  { key: 'remark', label: '备注', width: 170 },
];

const toNum = (v: unknown): number => Number(v) || 0;
const totalQty = computed(() => rows.reduce((s, r) => s + toNum(r.qty), 0));
const totalAmount = computed(() =>
  rows.reduce((s, r) => s + toNum(r.qty) * toNum(r.price) * (toNum(r.discount) || 100) / 100, 0),
);

function addRow() {
  rows.push(emptyRow());
}
</script>

<template>
  <div class="flex h-full flex-col gap-[12px] p-[16px]">
    <div class="flex items-center justify-between">
      <h3 class="text-[16px] font-semibold text-black/88">
        开单表格演示（开发用）
      </h3>
      <n-button
        size="small"
        @click="addRow"
      >
        添加一行
      </n-button>
    </div>
    <div class="min-h-0 flex-1">
      <entry-table
        :columns="columns"
        :rows="rows"
        :min-rows="14"
      />
    </div>
    <div class="flex flex-none justify-end border-t border-[#f0f0f0] px-[12px] py-[10px] text-[14px]">
      <span class="text-black/65">
        数量 <span class="ml-[4px] font-medium text-black/88">{{ totalQty }}</span>
      </span>
      <span class="ml-[24px] text-black/65">
        金额 <span class="ml-[4px] font-medium text-black/88">{{ money(totalAmount) }}</span>
      </span>
    </div>
  </div>
</template>
