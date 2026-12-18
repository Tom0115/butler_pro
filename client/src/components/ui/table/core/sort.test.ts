import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextSorterState, sortRows, CELL_SORT_FNS } from './sort';
import type { DisplayColumn } from './column';

interface Line {
  name: string;
  price: string;
  qty: number | null;
}

const columns: DisplayColumn<Line>[] = [
  { key: 'name', title: '品名', sorter: true, sortFn: 'text' },
  { key: 'price', title: '单价', sorter: true, sortValue: (row) => row.price },
  { key: 'qty', title: '数量', sorter: true },
];

test('nextSorterState 三态循环 asc→desc→无', () => {
  assert.deepEqual(nextSorterState(undefined, 'price'), { key: 'price', order: 'asc' });
  assert.deepEqual(nextSorterState({ key: 'price', order: 'asc' }, 'price'), { key: 'price', order: 'desc' });
  assert.deepEqual(nextSorterState({ key: 'price', order: 'desc' }, 'price'), { key: 'price', order: null });
  assert.deepEqual(nextSorterState({ key: 'price', order: null }, 'price'), { key: 'price', order: 'asc' });
  assert.deepEqual(nextSorterState({ key: 'price', order: 'asc' }, 'qty'), { key: 'qty', order: 'asc' });
});

test('sortRows 字符串数值列经 sortValue 按数值排', () => {
  const rows: Line[] = [
    { name: 'a', price: '9.00', qty: 1 },
    { name: 'b', price: '100.00', qty: 1 },
    { name: 'c', price: '2.00', qty: 1 },
  ];
  const sorted = sortRows(rows, { key: 'price', order: 'asc' }, columns);
  assert.deepEqual(sorted.map((row) => row.name), ['c', 'a', 'b']);
  const desc = sortRows(rows, { key: 'price', order: 'desc' }, columns);
  assert.deepEqual(desc.map((row) => row.name), ['b', 'a', 'c']);
});

test('sortRows 数值字段 basic 直接按数值排', () => {
  const rows: Line[] = [
    { name: 'a', price: '1.00', qty: 2 },
    { name: 'b', price: '1.00', qty: 10 },
    { name: 'c', price: '1.00', qty: 9 },
  ];
  const sorted = sortRows(rows, { key: 'qty', order: 'asc' }, columns);
  assert.deepEqual(sorted.map((row) => row.qty), [2, 9, 10]);
});

test('sortRows 纯数字字符串经 basic 按数值排（canonical 金额语义）', () => {
  const rows: Line[] = [
    { name: 'a', price: '999.00', qty: 1 },
    { name: 'b', price: '1000.00', qty: 1 },
    { name: 'c', price: '2.00', qty: 1 },
  ];
  const sorted = sortRows(rows, { key: 'price', order: 'asc' }, columns);
  assert.deepEqual(sorted.map((row) => row.name), ['c', 'a', 'b']);
});

test('sortRows 非数字文本按字典序排', () => {
  const rows: Line[] = [
    { name: 'banana', price: '1.00', qty: 1 },
    { name: 'Apple', price: '1.00', qty: 1 },
    { name: 'cherry', price: '1.00', qty: 1 },
  ];
  const sorted = sortRows(rows, { key: 'name', order: 'asc' }, columns);
  assert.deepEqual(sorted.map((row) => row.name), ['Apple', 'banana', 'cherry']);
});

test('sortRows 空值恒排末尾', () => {
  const rows: Line[] = [
    { name: 'a', price: '5.00', qty: null },
    { name: 'b', price: '5.00', qty: 3 },
    { name: 'c', price: '5.00', qty: 1 },
  ];
  const asc = sortRows(rows, { key: 'qty', order: 'asc' }, columns);
  assert.deepEqual(asc.map((row) => row.name), ['c', 'b', 'a']);
  const desc = sortRows(rows, { key: 'qty', order: 'desc' }, columns);
  assert.deepEqual(desc.map((row) => row.name), ['b', 'c', 'a']);
});

test('sortRows 自定义比较器', () => {
  const custom: DisplayColumn<Line>[] = [
    {
      key: 'name',
      title: '品名',
      sorter: true,
      sortFn: (a, b) => String(b ?? '').localeCompare(String(a ?? '')),
    },
  ];
  const rows: Line[] = [
    { name: '甲', price: '', qty: 1 },
    { name: '乙', price: '', qty: 1 },
  ];
  const sorted = sortRows(rows, { key: 'name', order: 'asc' }, custom);
  assert.deepEqual(sorted.map((row) => row.name), ['乙', '甲']);
});

test('sortRows 非 sorter 列或无排序态返回原序拷贝', () => {
  const rows: Line[] = [
    { name: 'a', price: '2.00', qty: 1 },
    { name: 'b', price: '1.00', qty: 1 },
  ];
  const noSorter: DisplayColumn<Line>[] = [{ key: 'price', title: '单价' }];
  const untouched = sortRows(rows, { key: 'price', order: 'asc' }, noSorter);
  assert.deepEqual(untouched, rows);
  assert.notEqual(untouched, rows);
  assert.deepEqual(sortRows(rows, { key: 'price', order: null }, columns).map((row) => row.name), ['a', 'b']);
});

test('内置排序函数名', () => {
  assert.equal(CELL_SORT_FNS.basic('a2', 'a10') > 0, true);
  assert.equal(CELL_SORT_FNS.alphanumeric('a2', 'a10') < 0, true);
  assert.equal(CELL_SORT_FNS.text('B', 'a') > 0, true);
});
