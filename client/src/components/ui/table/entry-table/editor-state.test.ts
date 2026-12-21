import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyEditorInput,
  cancelEditor,
  commitEditor,
  editorCompositionEnd,
  editorCompositionStart,
  openEditor,
} from './editor-state';
import type { EntryColumn } from './types';

interface Row {
  id: string;
  qty: string;
}

const qtyColumn: EntryColumn<Row> = {
  key: 'qty',
  title: '数量',
  inputMode: 'decimal',
  emptyDefault: '1',
  min: '0',
};

test('open captures original text and edit input emits sanitized value', () => {
  const row: Row = { id: 'r1', qty: '2' };
  const session = openEditor({
    token: 7,
    row,
    rowKey: 'r1',
    column: qtyColumn,
    mode: 'edit',
  });
  assert.equal(session.draft, '2');
  assert.equal(session.originalValue, '2');
  const applied = applyEditorInput(session, '3-abc.5');
  assert.equal(applied.result.draft, '3.5');
  assert.equal(applied.result.emit, true);
  assert.equal(applied.session.dirty, true);
  assert.equal(applyEditorInput(applied.session, '3a.5').result.emit, false);
});

test('commit normalizes decimal and only emits when value changes', () => {
  const row: Row = { id: 'r1', qty: '2' };
  const session = openEditor({
    token: 1,
    row,
    rowKey: 'r1',
    column: qtyColumn,
    mode: 'edit',
  });
  assert.deepEqual(commitEditor(session), { value: '2.00' });
  const typed = applyEditorInput(session, '').session;
  assert.deepEqual(commitEditor(typed), { value: '1.00' });
  const cleaned = applyEditorInput(session, '3').session;
  assert.deepEqual(commitEditor(cleaned), { value: '3.00' });
});

test('cancel restores original only when dirty', () => {
  const row: Row = { id: 'r1', qty: '2' };
  const session = openEditor({
    token: 1,
    row,
    rowKey: 'r1',
    column: qtyColumn,
    mode: 'edit',
  });
  assert.deepEqual(cancelEditor(session), { value: null });
  const typed = applyEditorInput(session, '5').session;
  assert.deepEqual(cancelEditor(typed), { value: '2' });
});

test('replace mode never emits value and ignores cancel', () => {
  const productColumn: EntryColumn<Row> = {
    key: 'qty',
    title: '数量',
    lockedWhen: () => true,
    suggest: { search: () => [], onPick: () => undefined },
  };
  const row: Row = { id: 'r1', qty: '2' };
  const session = openEditor({
    token: 1,
    row,
    rowKey: 'r1',
    column: productColumn,
    mode: 'replace',
  });
  const typed = applyEditorInput(session, '墙体');
  assert.equal(typed.result.emit, false);
  assert.equal(typed.session.draft, '墙体');
  assert.deepEqual(commitEditor(typed.session), { value: null });
  assert.deepEqual(cancelEditor(typed.session), { value: null });
});

test('composition start/end tracks state without emitting during composition', () => {
  const row: Row = { id: 'r1', qty: '2' };
  const session = openEditor({
    token: 1,
    row,
    rowKey: 'r1',
    column: qtyColumn,
    mode: 'edit',
  });
  const composing = editorCompositionStart(session);
  assert.equal(composing.composing, true);
  assert.equal(editorCompositionStart(composing), composing);
  const ended = editorCompositionEnd(composing);
  assert.equal(ended.composing, false);
  assert.equal(editorCompositionEnd(ended), ended);
});
