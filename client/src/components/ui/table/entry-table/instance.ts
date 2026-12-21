export interface EntryTableInstance {
  focusCell(rowKey: string, key: string): void;
  clearActive(): void;
  resetWidths(): void;
}
