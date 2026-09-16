<script setup lang="ts">
import { computed, reactive, toRaw } from 'vue';
import EntryTable from '@/components/ui/entry-table/EntryTable.vue';
import type { EntryColumn, EntryRow } from '@/components/ui/entry-table';
import { toastUndo } from '@/api/toast';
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
// 初始行数：行结构与初始数量都由持有 rows 的页面决定（组件不拥有数据，不再提供补位行）
const INITIAL_ROWS = 5;
const rows = reactive<DemoRow[]>(Array.from({ length: INITIAL_ROWS }, emptyRow));

const columns: EntryColumn[] = [
  { key: 'name', label: '商品名称', width: 230, placeholder: '输入商品名称/规格/货号/条码' },
  { key: 'spec', label: '规格型号', width: 130 },
  { key: 'unit', label: '单位', width: 80, align: 'center' },
  { key: 'qty', label: '数量', width: 100, align: 'right', inputMode: 'decimal' },
  { key: 'price', label: '单价', width: 100, align: 'right', inputMode: 'decimal' },
  { key: 'discount', label: '折扣率', width: 90, align: 'right', inputMode: 'decimal' },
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
  // 备注不设 width = 弹性列：吃掉宽屏余量，也吸收其他列拖拽调宽的增量（见 EntryColumn.width 说明）
  { key: 'remark', label: '备注' },
];

const toNum = (v: unknown): number => Number(v) || 0;
const totalQty = computed(() => rows.reduce((s, r) => s + toNum(r.qty), 0));
const totalAmount = computed(() =>
  rows.reduce((s, r) => s + toNum(r.qty) * toNum(r.price) * (toNum(r.discount) || 100) / 100, 0),
);

// 行内加号 = 在本行下方插入
function insertRow(index: number) {
  rows.splice(index, 0, emptyRow());
}

const isBlankRow = (r: DemoRow) => Object.values(r).every((v) => v === '' || v == null);

// 删行不弹确认：空行直接删；有内容的行给 5 秒"撤销"（原位插回）；
// 删空后自动补一行空白，保证表格永远可继续录入（撤销时该补位行若仍空白则一并移除）
function deleteRow(index: number) {
  const [removed] = rows.splice(index, 1);
  let placeholder: DemoRow | null = null;
  if (rows.length === 0) {
    placeholder = emptyRow();
    rows.push(placeholder);
  }
  if (!removed || isBlankRow(removed)) return;
  toastUndo(`已删除第 ${index + 1} 行`, () => {
    // reactive 数组取出的是代理，须 toRaw 后再与原始对象比对身份
    if (placeholder && rows.length === 1 && toRaw(rows[0]) === placeholder && isBlankRow(placeholder)) rows.splice(0, 1);
    rows.splice(Math.min(index, rows.length), 0, removed);
  });
}

// ---------------- 性能基准（仅开发，/dev/entry-table?rows=N 预填 + window.__entryBench 压测） ----------------
function makeRow(i: number): DemoRow {
  return {
    ...emptyRow(),
    name: `商品 ${i + 1}`,
    spec: '500ml',
    unit: '箱',
    qty: (i % 9) + 1,
    price: ((i % 7) + 2) * 1.5,
    discount: 90,
  };
}
function setRows(n: number) {
  rows.length = 0;
  for (let i = 0; i < n; i++) rows.push(makeRow(i));
}
const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
onMounted(() => {
  const n = Number(new URLSearchParams(window.location.search).get('rows') ?? 0);
  if (n > 0) setRows(n);
  (window as unknown as Record<string, unknown>).__entryBench = {
    /** 渲染 N 行整表（重置数据 + 等两帧）的耗时 ms */
    async renderMs(n: number) {
      setRows(n);
      const t0 = performance.now();
      await frame();
      await frame();
      return Math.round((performance.now() - t0) * 100) / 100;
    },
    /** 点击激活某行某格（默认最后一行）到渲染完成的耗时 ms */
    async clickMs(rowIdx = -1) {
      const tr = document.querySelectorAll('tbody tr')[rowIdx < 0 ? document.querySelectorAll('tbody tr').length + rowIdx : rowIdx];
      const td = tr?.querySelectorAll('td')[1] as HTMLElement | undefined;
      if (!td) return 'no cell';
      const t0 = performance.now();
      td.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await frame();
      await frame();
      return Math.round((performance.now() - t0) * 100) / 100;
    },
    /** 激活格上 Enter 跳格的耗时 ms（须先有一格处于编辑态） */
    async enterMs() {
      const input = document.activeElement as HTMLInputElement | null;
      if (!input || !input.classList.contains('entry-input')) return 'no active input';
      const t0 = performance.now();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await frame();
      await frame();
      return Math.round((performance.now() - t0) * 100) / 100;
    },
    /** 激活格上键入一个字符（v-model 全表 diff）的耗时 ms */
    async typeMs() {
      const input = document.activeElement as HTMLInputElement | null;
      if (!input || !input.classList.contains('entry-input')) return 'no active input';
      const t0 = performance.now();
      input.value = String(Math.random()).slice(0, 5);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await frame();
      await frame();
      return Math.round((performance.now() - t0) * 100) / 100;
    },
  };
});
</script>

<template>
  <div class="flex h-full flex-col gap-[12px] p-[16px]">
    <h3 class="text-[16px] font-semibold text-black/88">
      开单表格演示（开发用）
    </h3>
    <div class="min-h-0 flex-1">
      <entry-table
        :columns="columns"
        :rows="rows"
        caption="开单明细"
        persistence-key="dev-entry-table"
        @insert-row="insertRow"
        @delete-row="deleteRow"
      />
    </div>
    <!-- 汇总条：合计在右；加行/删行都在表格行把手（悬停序号列的加/减圆钮），主路径是末行 Enter 续行 -->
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
