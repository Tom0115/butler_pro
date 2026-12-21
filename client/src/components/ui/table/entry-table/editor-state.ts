import { editText, normalizeEntryCommit, sanitizeEntryInput } from './cell-value';
import type { EntryColumn } from './types';

export type EditorMode = 'edit' | 'replace';

export interface EditorSession<Row extends object> {
  token: number;
  rowKey: string;
  columnKey: string;
  mode: EditorMode;
  originalRaw: string;
  originalValue: string;
  draft: string;
  composing: boolean;
  dirty: boolean;
  column: EntryColumn<Row>;
}

export interface EditorInputResult {
  draft: string;
  emit: boolean;
}

export function openEditor<Row extends object>(options: {
  token: number;
  row: Row;
  rowKey: string;
  column: EntryColumn<Row>;
  mode: EditorMode;
}): EditorSession<Row> {
  const text = editText(options.row, options.column);
  const originalValue = text;
  return {
    token: options.token,
    rowKey: options.rowKey,
    columnKey: options.column.key as string,
    mode: options.mode,
    originalRaw: text,
    originalValue,
    draft: text,
    composing: false,
    dirty: false,
    column: options.column,
  };
}

export function editorCompositionStart<Row extends object>(
  session: EditorSession<Row>,
): EditorSession<Row> {
  if (session.composing) return session;
  return { ...session, composing: true };
}

export function editorCompositionEnd<Row extends object>(
  session: EditorSession<Row>,
): EditorSession<Row> {
  if (!session.composing) return session;
  return { ...session, composing: false };
}

export function applyEditorInput<Row extends object>(
  session: EditorSession<Row>,
  rawText: string,
): { session: EditorSession<Row>; result: EditorInputResult } {
  const sanitized = sanitizeEntryInput(session.column, rawText);
  const unchanged = sanitized === session.draft;
  if (unchanged) {
    return { session, result: { draft: sanitized, emit: false } };
  }
  const emit = session.mode === 'edit';
  const next: EditorSession<Row> = {
    ...session,
    draft: sanitized,
    dirty: session.dirty || emit,
  };
  return { session: next, result: { draft: sanitized, emit } };
}

export function commitEditor<Row extends object>(
  session: EditorSession<Row>,
): { value: string | null } {
  if (session.mode === 'replace') return { value: null };
  const normalized = normalizeEntryCommit(session.column, session.draft);
  if (normalized === session.draft && !session.dirty) return { value: null };
  if (normalized === session.originalValue && !session.dirty) return { value: null };
  return { value: normalized };
}

export function cancelEditor<Row extends object>(
  session: EditorSession<Row>,
): { value: string | null } {
  if (session.mode === 'replace') return { value: null };
  if (!session.dirty) return { value: null };
  return { value: session.originalValue };
}
