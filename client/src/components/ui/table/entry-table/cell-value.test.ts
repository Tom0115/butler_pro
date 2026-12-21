import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cellText,
  displayTitle,
  editText,
  isColumnEditable,
  isLockedCell,
  isReplaceMode,
  isRowBlank,
  isZeroValue,
  normalizeEntryCommit,
  sanitizeEntryInput,
  warnBelowText,
} from './cell-value';
import type { EntryColumn, EntrySuggestConfig } from './types';

interface Row {
  id: string;
  name: string;
  qty: string;
  price: string;
}

const suggest: EntrySuggestConfig<unknown, Row> = {
  search: () => [],
  onPick: () => undefined,
};

function column(overrides: Partial<EntryColumn<Row>>): EntryColumn<Row> {
  return { key: 'qty', title: '数量', ...overrides };
}

test('decimal sanitize strips invalid chars and respects non-negative bound', () => {
  const col = column({ inputMode: 'decimal', min: '0' });
  assert.equal(sanitizeEntryInput(col, '12a.3.4'), '12.34');
  assert.equal(sanitizeEntryInput(col, '-5'), '5');
  assert.equal(sanitizeEntryInput(col, '１２．５'), '12.5');
  const signed = column({ inputMode: 'decimal', min: '-10' });
  assert.equal(sanitizeEntryInput(signed, '-5'), '-5');
});

test('decimal commit normalizes precision, bounds, default and empty values', () => {
  const col = column({ inputMode: 'decimal', min: '0', max: '100' });
  assert.equal(normalizeEntryCommit(col, '12.345'), '12.35');
  assert.equal(normalizeEntryCommit(col, '120'), '100.00');
  assert.equal(normalizeEntryCommit(col, '-3'), '0.00');
  assert.equal(normalizeEntryCommit(col, ''), '');
  assert.equal(normalizeEntryCommit(col, '.'), '');
  const withDefault = column({ inputMode: 'decimal', emptyDefault: '1' });
  assert.equal(normalizeEntryCommit(withDefault, ''), '1.00');
  const minimal = column({
    inputMode: 'decimal',
    minimalDecimal: true,
    emptyDefault: '100',
  });
  assert.equal(normalizeEntryCommit(minimal, '2.50'), '2.5');
  assert.equal(normalizeEntryCommit(minimal, ''), '100');
});

test('text commit keeps raw text', () => {
  const col = column({ key: 'name', title: '品名' });
  assert.equal(normalizeEntryCommit(col, ' 墙壁开关 '), ' 墙壁开关 ');
  assert.equal(sanitizeEntryInput(col, '12.3'), '12.3');
});

test('display text honors blankWhen, format and lock helpers', () => {
  const row: Row = { id: 'r1', name: '墙壁开关', qty: '0', price: '12.50' };
  const amount = column({
    key: 'price',
    title: '金额',
    editable: false,
    blankWhen: (current) => current.name === '',
    format: (current) => `¥${current.price}`,
  });
  assert.equal(cellText(row, amount), '¥12.50');
  assert.equal(cellText({ ...row, name: '' }, amount), '');
  assert.equal(editText({ ...row, name: '' }, amount), '');
  const locked = column({ lockedWhen: () => true });
  assert.equal(isColumnEditable(row, locked), false);
  assert.equal(isLockedCell(row, locked), true);
  assert.equal(isReplaceMode(row, locked), false);
  assert.match(displayTitle(row, locked) ?? '', /由档案带出/);
  const replace = column({ lockedWhen: () => true, suggest });
  assert.equal(isColumnEditable(row, replace), true);
  assert.equal(isLockedCell(row, replace), false);
  assert.equal(isReplaceMode(row, replace), true);
  const slot = column({ slot: 'name-slot' });
  assert.equal(isColumnEditable(row, slot), false);
});

test('zero warning and below warning skip blank display rows', () => {
  const row: Row = { id: 'r1', name: '', qty: '', price: '0' };
  const col = column({
    key: 'price',
    title: '单价',
    warnZero: true,
    warnBelow: () => '低于进货价',
    blankWhen: (current) => current.name === '',
  });
  assert.equal(isZeroValue(row, col), false);
  assert.equal(warnBelowText(row, col), null);
  assert.equal(isZeroValue({ ...row, name: 'x' }, col), true);
  assert.equal(warnBelowText({ ...row, name: 'x' }, col), '低于进货价');
});

test('row blank treats empty, blankWhen and baseline defaults as blank', () => {
  const columns: EntryColumn<Row>[] = [
    column({ key: 'name', title: '品名' }),
    column({ key: 'qty', title: '数量', inputMode: 'decimal', emptyDefault: '1' }),
    column({ key: 'price', title: '单价', emptyDefault: '0' }),
  ];
  assert.equal(
    isRowBlank({ id: 'r1', name: '', qty: '1', price: '0' }, columns),
    true,
  );
  assert.equal(
    isRowBlank({ id: 'r1', name: '墙壁开关', qty: '1', price: '0' }, columns),
    false,
  );
  assert.equal(
    isRowBlank({ id: 'r1', name: '', qty: '2', price: '0' }, columns),
    false,
  );
});
