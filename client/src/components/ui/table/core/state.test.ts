import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextTick, ref } from 'vue';
import { createColumnLayoutState, useControlledModel } from './state';
import { tableStorageKey } from './persistence';

class FakeStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

interface Col {
  key: string;
  hideable?: boolean;
  defaultHidden?: boolean;
  width?: number;
}

const columnsOf = (cols: Col[]) => () => cols;

test('useControlledModel 受控优先、内部值同步、emit 通知', () => {
  const external = ref<string | undefined>(undefined);
  let emitted: string | null = null;
  const model = useControlledModel(
    () => external.value,
    (value) => (emitted = value),
    'inner-init',
  );
  assert.equal(model.value, 'inner-init');
  model.value = 'next';
  assert.equal(emitted, 'next');
  assert.equal(model.value, 'next');
  external.value = 'outer';
  assert.equal(model.value, 'outer');
  external.value = undefined;
  assert.equal(model.value, 'next');
});

test('列布局状态：持久序装载与列集变更加入', () => {
  const storage = new FakeStorage();
  storage.setItem(
    tableStorageKey('t1'),
    JSON.stringify({ v: 1, widths: { a: 100 }, order: ['c', 'a'], visibility: {} }),
  );
  const cols = [{ key: 'a' }, { key: 'b' }, { key: 'c' }, { key: 'd' }];
  const state = createColumnLayoutState({
    columns: columnsOf(cols),
    persistenceKey: 't1',
    storage,
  });
  assert.deepEqual(state.orderedKeys.value, ['c', 'a', 'b', 'd']);
  assert.equal(state.isAtDefault.value, false);
});

test('setHiddenKeys 尽藏兜底保首列可见', () => {
  const cols = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
  const state = createColumnLayoutState({ columns: columnsOf(cols) });
  state.setHiddenKeys(['a', 'b', 'c']);
  assert.equal(state.visibleKeys.value.size, 1);
  assert.equal(state.visibleKeys.value.has('a'), true);
});

test('声明式 fixed 初始固定、修改后可重置回声明态', () => {
  const cols = [
    { key: 'a', fixed: 'left' as const },
    { key: 'b' },
    { key: 'c', fixed: 'right' as const },
  ];
  const state = createColumnLayoutState({ columns: columnsOf(cols) });
  assert.deepEqual(state.pinning.value, { left: ['a'], right: ['c'] });
  assert.deepEqual(state.renderKeys.value, ['a', 'b', 'c']);
  assert.equal(state.isAtDefault.value, true);
  state.setPin('b', 'left');
  assert.equal(state.isAtDefault.value, false);
  state.reset();
  assert.deepEqual(state.pinning.value, { left: ['a'], right: ['c'] });
  assert.equal(state.isAtDefault.value, true);
});

test('setPin 与 commitPanelLayout', () => {
  const cols = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
  const state = createColumnLayoutState({ columns: columnsOf(cols) });
  state.setPin('c', 'right');
  assert.deepEqual(state.panelLayout.value, { left: [], center: ['a', 'b'], right: ['c'] });
  state.setPin('c', null);
  assert.deepEqual(state.panelLayout.value, { left: [], center: ['a', 'b', 'c'], right: [] });
  state.commitPanelLayout({ left: ['b'], center: ['a', 'c'], right: [] });
  assert.deepEqual(state.orderedKeys.value, ['b', 'a', 'c']);
  assert.deepEqual(state.renderKeys.value, ['b', 'a', 'c']);
});

test('reset 清空覆盖并清存储', () => {
  const storage = new FakeStorage();
  const cols = [{ key: 'a', width: 100 }, { key: 'b' }];
  const state = createColumnLayoutState({
    columns: columnsOf(cols),
    persistenceKey: 't2',
    storage,
  });
  state.setWidth('a', 200);
  state.setHiddenKeys(['b']);
  state.reset();
  assert.deepEqual(state.widths.value, {});
  assert.deepEqual(state.visibility.value, {});
  assert.deepEqual(state.orderedKeys.value, ['a', 'b']);
  assert.equal(state.isAtDefault.value, true);
  assert.equal(storage.getItem(tableStorageKey('t2')), null);
});

test('持久化保存过滤未知键与恒显列偏好', async () => {
  const storage = new FakeStorage();
  const cols = ref<Col[]>([{ key: 'a' }, { key: 'b', hideable: false }]);
  const state = createColumnLayoutState({
    columns: () => cols.value,
    persistenceKey: 't3',
    storage,
  });
  state.setWidth('a', 120);
  state.setWidth('ghost', 90);
  state.visibility.value = { b: false };
  await new Promise((resolve) => setTimeout(resolve, 350));
  const raw = storage.getItem(tableStorageKey('t3'));
  assert.ok(raw);
  const parsed = JSON.parse(raw) as {
    widths: Record<string, number>;
    visibility: Record<string, boolean>;
  };
  assert.deepEqual(parsed.widths, { a: 120 });
  assert.deepEqual(parsed.visibility, {});
  await nextTick();
});
