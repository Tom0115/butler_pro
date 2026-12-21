import { ref, type Ref } from 'vue';
import type { EntryCellError } from './types';

export interface EntryLineMark {
  filledIndex: number;
  key: string;
  message?: string;
}

export interface EntryLinesOptions<Line extends object> {
  createLine: () => Line;
  initialBlankCount?: number;
  isFilled?: (line: Line) => boolean;
  isBlank?: (line: Line) => boolean;
  rowKeyField?: string;
}

export interface EntryLinesApi<Line extends object> {
  lines: Ref<Line[]>;
  rowKeyOf(line: Line): string;
  reset(count?: number): void;
  insertBelow(rowKey: string): string | null;
  insertAtEnd(): string;
  insertAt(index: number): string | null;
  remove(rowKey: string): boolean;
  removeAt(index: number): boolean;
  copyAboveInto(
    rowKey: string,
    assign?: (target: Line, source: Line) => void,
  ): boolean;
  setCell(rowKey: string, key: string, value: unknown): boolean;
  ensureTailBlank(): void;
  filledIndexes(): number[];
  filledRowKeys(): string[];
  dataIndexOfFilled(filledIndex: number): number | null;
  cellMarks(marks: readonly EntryLineMark[]): EntryCellError[];
}

export function useEntryLines<Line extends object>(
  options: EntryLinesOptions<Line>,
): EntryLinesApi<Line> {
  const keyField = options.rowKeyField ?? 'key';
  const lines = ref<Line[]>([]) as Ref<Line[]>;

  function rowKeyOf(line: Line): string {
    const raw = (line as Record<string, unknown>)[keyField];
    return raw == null ? '' : String(raw);
  }

  function indexOfKey(rowKey: string): number {
    return lines.value.findIndex((line) => rowKeyOf(line) === rowKey);
  }

  function validateDev(): void {
    if (!import.meta.env?.DEV) return;
    const seen = new Set<string>();
    let missing = false;
    for (const line of lines.value) {
      const key = rowKeyOf(line);
      if (key === '') {
        missing = true;
        continue;
      }
      if (seen.has(key)) {
        console.error(`[entry-table] 行 key 重复：${key}`);
      }
      seen.add(key);
    }
    if (missing) console.error('[entry-table] 行 key 缺失或为空');
  }

  function reset(count = options.initialBlankCount ?? 8): void {
    lines.value = Array.from({ length: Math.max(0, Math.trunc(count)) }, () =>
      options.createLine(),
    );
    validateDev();
  }

  function insertBelow(rowKey: string): string | null {
    const index = indexOfKey(rowKey);
    if (index < 0) return null;
    const line = options.createLine();
    lines.value.splice(index + 1, 0, line);
    validateDev();
    return rowKeyOf(line);
  }

  function insertAtEnd(): string {
    const line = options.createLine();
    lines.value.push(line);
    validateDev();
    return rowKeyOf(line);
  }

  function insertAt(index: number): string | null {
    const at = Math.min(lines.value.length, Math.max(0, Math.trunc(index)));
    const line = options.createLine();
    lines.value.splice(at, 0, line);
    validateDev();
    return rowKeyOf(line);
  }

  function removeAt(index: number): boolean {
    if (index < 0 || index >= lines.value.length) return false;
    lines.value.splice(index, 1);
    return true;
  }

  function remove(rowKey: string): boolean {
    const index = indexOfKey(rowKey);
    if (index < 0) return false;
    lines.value.splice(index, 1);
    return true;
  }

  function defaultAssign(target: Line, source: Line): void {
    const targetRecord = target as Record<string, unknown>;
    const preservedKey = targetRecord[keyField];
    Object.assign(target, source);
    targetRecord[keyField] = preservedKey;
  }

  function copyAboveInto(
    rowKey: string,
    assign?: (target: Line, source: Line) => void,
  ): boolean {
    const index = indexOfKey(rowKey);
    if (index <= 0) return false;
    const target = lines.value[index]!;
    const source = lines.value[index - 1]!;
    if (options.isBlank && !options.isBlank(target)) return false;
    if (assign) assign(target, source);
    else defaultAssign(target, source);
    return true;
  }

  function ensureTailBlank(): void {
    if (!options.isFilled) return;
    const last = lines.value[lines.value.length - 1];
    if (last && options.isFilled(last)) {
      const line = options.createLine();
      lines.value.push(line);
      validateDev();
    }
  }

  function setCell(rowKey: string, key: string, value: unknown): boolean {
    const line = lines.value.find((candidate) => rowKeyOf(candidate) === rowKey);
    if (!line) return false;
    (line as Record<string, unknown>)[key] = value;
    ensureTailBlank();
    return true;
  }

  function filledIndexes(): number[] {
    if (!options.isFilled) return lines.value.map((_, index) => index);
    const indexes: number[] = [];
    lines.value.forEach((line, index) => {
      if (options.isFilled!(line)) indexes.push(index);
    });
    return indexes;
  }

  function filledRowKeys(): string[] {
    return filledIndexes()
      .map((index) => lines.value[index])
      .filter((line): line is Line => line != null)
      .map((line) => rowKeyOf(line));
  }

  function dataIndexOfFilled(filledIndex: number): number | null {
    if (!options.isFilled) {
      return filledIndex >= 0 && filledIndex < lines.value.length ? filledIndex : null;
    }
    return filledIndexes()[filledIndex] ?? null;
  }

  function cellMarks(marks: readonly EntryLineMark[]): EntryCellError[] {
    const errors: EntryCellError[] = [];
    for (const mark of marks) {
      const dataIndex = dataIndexOfFilled(mark.filledIndex);
      if (dataIndex == null) continue;
      const line = lines.value[dataIndex];
      if (!line) continue;
      errors.push({
        rowKey: rowKeyOf(line),
        key: mark.key,
        message: mark.message,
      });
    }
    return errors;
  }

  reset();

  return {
    lines,
    rowKeyOf,
    reset,
    insertBelow,
    insertAtEnd,
    insertAt,
    remove,
    removeAt,
    copyAboveInto,
    setCell,
    ensureTailBlank,
    filledIndexes,
    filledRowKeys,
    dataIndexOfFilled,
    cellMarks,
  };
}
