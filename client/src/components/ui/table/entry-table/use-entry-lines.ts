import { ref, type Ref } from 'vue';
import type { TableCellError } from '../core/types';

export interface EntryLineMark {
  filledIndex: number;
  key: string;
  message?: string;
}

export interface EntryLinesOptions<Line extends object> {
  createLine: () => Line;
  initialBlankCount?: number;
  isFilled?: (line: Line) => boolean;
}

export interface EntryLinesApi<Line extends object> {
  lines: Ref<Line[]>;
  reset(count?: number): void;
  insertAt(index: number): void;
  removeAt(index: number): void;
  copyAboveInto(index: number, assign?: (target: Line, source: Line) => void): void;
  ensureTailBlank(): void;
  filledIndexes(): number[];
  dataIndexOfFilled(filledIndex: number): number | null;
  cellMarks(marks: readonly EntryLineMark[]): TableCellError[];
}

export function useEntryLines<Line extends object>(options: EntryLinesOptions<Line>): EntryLinesApi<Line> {
  const lines = ref<Line[]>([]) as Ref<Line[]>;

  function reset(count = options.initialBlankCount ?? 8): void {
    lines.value = Array.from({ length: count }, () => options.createLine());
  }

  function insertAt(index: number): void {
    lines.value.splice(index, 0, options.createLine());
  }

  function removeAt(index: number): void {
    lines.value.splice(index, 1);
  }

  function copyAboveInto(index: number, assign?: (target: Line, source: Line) => void): void {
    const source = lines.value[index - 1];
    const target = lines.value[index];
    if (!source || !target) return;
    if (assign) assign(target, source);
    else Object.assign(target, source);
  }

  function ensureTailBlank(): void {
    if (!options.isFilled) return;
    const last = lines.value[lines.value.length - 1];
    if (last && options.isFilled(last)) lines.value.push(options.createLine());
  }

  function filledIndexes(): number[] {
    if (!options.isFilled) return lines.value.map((_, index) => index);
    const indexes: number[] = [];
    lines.value.forEach((line, index) => {
      if (options.isFilled!(line)) indexes.push(index);
    });
    return indexes;
  }

  function dataIndexOfFilled(filledIndex: number): number | null {
    if (!options.isFilled) return filledIndex >= 0 && filledIndex < lines.value.length ? filledIndex : null;
    return filledIndexes()[filledIndex] ?? null;
  }

  function cellMarks(marks: readonly EntryLineMark[]): TableCellError[] {
    return marks.flatMap((mark) => {
      const dataIndex = dataIndexOfFilled(mark.filledIndex);
      if (dataIndex == null) return [];
      return [{ row: dataIndex, key: mark.key, message: mark.message }];
    });
  }

  reset();

  return { lines, reset, insertAt, removeAt, copyAboveInto, ensureTailBlank, filledIndexes, dataIndexOfFilled, cellMarks };
}
