import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  firstEditableColumn,
  horizontalCell,
  navColumnsOf,
  nextCell,
  prevCell,
  resolveKeyAction,
  verticalCell,
  type NavTable,
} from './navigation';
import type { EntryColumn } from './types';

interface Row {
  id: string;
  name: string;
  qty: string;
  price: string;
}

const columns: EntryColumn<Row>[] = [
  { key: 'name', title: '品名', width: 200 },
  {
    key: 'qty',
    title: '数量',
    width: 90,
    lockedWhen: (row) => row.name === '锁定',
  },
  { key: 'price', title: '单价', width: 100, editable: false },
];

const table: NavTable<Row> = {
  rows: [
    { id: 'r1', name: 'A', qty: '1', price: '2' },
    { id: 'r2', name: '锁定', qty: '1', price: '2' },
    { id: 'r3', name: 'C', qty: '1', price: '2' },
  ],
  rowKeys: ['r1', 'r2', 'r3'],
  columns,
};

test('nav columns skip static/slot/locked and keep replace-mode suggest columns', () => {
  assert.deepEqual(
    navColumnsOf(table.rows[0]!, columns).map((column) => column.key),
    ['name', 'qty'],
  );
  assert.deepEqual(
    navColumnsOf(table.rows[1]!, columns).map((column) => column.key),
    ['name'],
  );
  const replaceColumns: EntryColumn<Row>[] = [
    { key: 'name', title: '品名', lockedWhen: () => true, suggest: { search: () => [], onPick: () => undefined } },
  ];
  assert.deepEqual(
    navColumnsOf(table.rows[0]!, replaceColumns).map((column) => column.key),
    ['name'],
  );
});

test('nextCell crosses rows in visual order and returns null at grid end', () => {
  assert.deepEqual(nextCell(table, { rowKey: 'r1', key: 'name' }), {
    rowKey: 'r1',
    key: 'qty',
  });
  assert.deepEqual(nextCell(table, { rowKey: 'r1', key: 'qty' }), {
    rowKey: 'r2',
    key: 'name',
  });
  assert.deepEqual(nextCell(table, { rowKey: 'r2', key: 'name' }), {
    rowKey: 'r3',
    key: 'name',
  });
  assert.equal(nextCell(table, { rowKey: 'r3', key: 'qty' }), null);
  const singleColumn: NavTable<Row> = {
    rows: [{ id: 'r1', name: 'A', qty: '1', price: '0' }],
    rowKeys: ['r1'],
    columns: [{ key: 'name', title: '品名' }],
  };
  assert.equal(nextCell(singleColumn, { rowKey: 'r1', key: 'name' }), null);
  assert.deepEqual(prevCell(singleColumn, { rowKey: 'r1', key: 'name' }), null);
});

test('prevCell reverses across rows', () => {
  assert.deepEqual(prevCell(table, { rowKey: 'r3', key: 'name' }), {
    rowKey: 'r2',
    key: 'name',
  });
  assert.deepEqual(prevCell(table, { rowKey: 'r1', key: 'qty' }), {
    rowKey: 'r1',
    key: 'name',
  });
  assert.equal(prevCell(table, { rowKey: 'r1', key: 'name' }), null);
});

test('verticalCell skips rows where the column is locked', () => {
  assert.deepEqual(verticalCell(table, { rowKey: 'r1', key: 'qty' }, 1), {
    rowKey: 'r3',
    key: 'qty',
  });
  assert.deepEqual(verticalCell(table, { rowKey: 'r2', key: 'qty' }, 1), {
    rowKey: 'r3',
    key: 'qty',
  });
  assert.deepEqual(verticalCell(table, { rowKey: 'r2', key: 'qty' }, -1), {
    rowKey: 'r1',
    key: 'qty',
  });
  assert.deepEqual(verticalCell(table, { rowKey: 'r3', key: 'qty' }, -1), {
    rowKey: 'r1',
    key: 'qty',
  });
});

test('horizontalCell moves within editable columns and stops at edges', () => {
  assert.deepEqual(horizontalCell(table, { rowKey: 'r1', key: 'name' }, 1), {
    rowKey: 'r1',
    key: 'qty',
  });
  assert.equal(horizontalCell(table, { rowKey: 'r1', key: 'name' }, -1), null);
  assert.equal(horizontalCell(table, { rowKey: 'r1', key: 'qty' }, 1), null);
  assert.equal(firstEditableColumn(table.rows[2]!, columns), 'name');
});

test('resolveKeyAction maps plain navigation keys', () => {
  const base = {
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
  };
  const ctx = {
    suggestOpen: false,
    suggestBusy: false,
    selectionStart: 0,
    selectionEnd: 0,
    valueLength: 0,
  };
  assert.deepEqual(resolveKeyAction({ ...base, key: 'Enter' }, ctx), {
    type: 'move-next',
    append: true,
  });
  assert.deepEqual(resolveKeyAction({ ...base, key: 'Tab' }, ctx), {
    type: 'move-next',
    append: false,
  });
  assert.deepEqual(resolveKeyAction({ ...base, key: 'Tab', shiftKey: true }, ctx), {
    type: 'move-prev',
  });
  assert.deepEqual(resolveKeyAction({ ...base, key: 'ArrowDown' }, ctx), {
    type: 'vertical',
    delta: 1,
  });
  assert.deepEqual(resolveKeyAction({ ...base, key: 'ArrowLeft' }, ctx), {
    type: 'horizontal',
    delta: -1,
  });
  assert.deepEqual(resolveKeyAction({ ...base, key: 'ArrowRight' }, ctx), {
    type: 'horizontal',
    delta: 1,
  });
  assert.deepEqual(resolveKeyAction({ ...base, key: 'd', ctrlKey: true }, ctx), {
    type: 'copy-above',
  });
  assert.deepEqual(resolveKeyAction({ ...base, key: 'Escape' }, ctx), {
    type: 'escape',
  });
});

test('resolveKeyAction handles caret boundary and composition/suggest guards', () => {
  const base = {
    key: 'ArrowRight',
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
  };
  const ctx = {
    suggestOpen: false,
    suggestBusy: false,
    selectionStart: 1,
    selectionEnd: 1,
    valueLength: 3,
  };
  assert.deepEqual(resolveKeyAction(base, ctx), { type: 'none' });
  assert.deepEqual(
    resolveKeyAction(base, { ...ctx, selectionStart: 3, selectionEnd: 3 }),
    { type: 'horizontal', delta: 1 },
  );
  assert.deepEqual(
    resolveKeyAction(base, { ...ctx, selectionStart: 0, selectionEnd: 3 }),
    { type: 'horizontal', delta: 1 },
  );
  assert.deepEqual(
    resolveKeyAction(base, { ...ctx, suggestOpen: true }),
    { type: 'none' },
  );
  assert.deepEqual(
    resolveKeyAction({ ...base, key: 'Enter' }, { ...ctx, suggestOpen: true }),
    { type: 'suggest-submit', reverse: false },
  );
  assert.deepEqual(
    resolveKeyAction(
      { ...base, key: 'ArrowDown' },
      { ...ctx, suggestBusy: true },
    ),
    { type: 'suggest-next' },
  );
  assert.deepEqual(
    resolveKeyAction({ ...base, key: 'ArrowDown', altKey: true }, ctx),
    { type: 'none' },
  );
});
