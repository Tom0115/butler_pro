import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';
import { useSuggest } from './use-suggest';
import type {
  EntryActiveCell,
  EntryColumn,
  EntrySuggestConfig,
  EntrySuggestPickContext,
} from './types';

interface Row {
  name: string;
}

function createHarness(noInitialHighlight = false) {
  const globalState = globalThis as { window?: unknown };
  const previousWindow = globalState.window;
  globalState.window = {
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
  };
  const activeCell = ref<EntryActiveCell | null>({ rowKey: 'r1', key: 'name' });
  const row: Row = { name: '' };
  const config: EntrySuggestConfig<{ id: number; name: string }, Row> = {
    search: () => [
      { id: 1, name: '一' },
      { id: 2, name: '二' },
      { id: 3, name: '三' },
    ],
    onPick() {},
    noInitialHighlight,
  };
  const column = {
    key: 'name',
    title: '名称',
    suggest: config,
  } as unknown as EntryColumn<Row>;
  const suggest = useSuggest<Row>({
    activeCell,
    rowOf: (rowKey) => (rowKey === 'r1' ? row : undefined),
    columnOf: (key) => (key === 'name' ? column : undefined),
    moveNext() {},
    movePrev() {},
    jumpTo: () => false,
    applyPickMany(cfg, items, context) {
      cfg.onPickMany(items, context);
    },
  });
  return {
    suggest,
    cleanup() {
      suggest.closeSuggest();
      if (previousWindow === undefined) delete globalState.window;
      else globalState.window = previousWindow;
    },
  };
}

interface MultiItem {
  id: string;
  name: string;
}

function createMultipleHarness() {
  const globalState = globalThis as { window?: unknown };
  const previousWindow = globalState.window;
  globalState.window = {
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
  };
  const activeCell = ref<EntryActiveCell | null>({ rowKey: 'r1', key: 'name' });
  const row: Row = { name: '' };
  const picks: Array<{
    items: MultiItem[];
    ctx: EntrySuggestPickContext<Row>;
  }> = [];
  let appliedCount = 0;
  const config: EntrySuggestConfig<MultiItem, Row> = {
    selectionMode: 'multiple',
    search: () => [
      { id: 'a', name: '一' },
      { id: 'b', name: '二' },
      { id: 'c', name: '三' },
    ],
    itemKey: (item) => item.id,
    debounce: 0,
    onPickMany(items, ctx) {
      picks.push({ items: [...items], ctx });
    },
  };
  const column = {
    key: 'name',
    title: '名称',
    suggest: config,
  } as unknown as EntryColumn<Row>;
  const suggest = useSuggest<Row>({
    activeCell,
    rowOf: (rowKey) => (rowKey === 'r1' ? row : undefined),
    columnOf: (key) => (key === 'name' ? column : undefined),
    moveNext() {},
    movePrev() {},
    jumpTo: () => false,
    applyPickMany(cfg, items, context) {
      appliedCount += 1;
      cfg.onPickMany(items, context);
    },
  });
  return {
    suggest,
    picks,
    appliedCount: () => appliedCount,
    row,
    cleanup() {
      suggest.closeSuggest();
      if (previousWindow === undefined) delete globalState.window;
      else globalState.window = previousWindow;
    },
  };
}

function createBothHarness() {
  const globalState = globalThis as { window?: unknown };
  const previousWindow = globalState.window;
  globalState.window = {
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
  };
  const activeCell = ref<EntryActiveCell | null>({ rowKey: 'r1', key: 'name' });
  const row: Row = { name: '' };
  const singlePicks: MultiItem[] = [];
  const manyPicks: MultiItem[][] = [];
  let appliedCount = 0;
  const config: EntrySuggestConfig<MultiItem, Row> = {
    selectionMode: 'both',
    search: () => [
      { id: 'a', name: '一' },
      { id: 'b', name: '二' },
      { id: 'c', name: '三' },
    ],
    itemKey: (item) => item.id,
    debounce: 0,
    onPick(item) {
      singlePicks.push(item);
    },
    onPickMany(items) {
      manyPicks.push([...items]);
    },
  };
  const column = {
    key: 'name',
    title: '名称',
    suggest: config,
  } as unknown as EntryColumn<Row>;
  const suggest = useSuggest<Row>({
    activeCell,
    rowOf: (rowKey) => (rowKey === 'r1' ? row : undefined),
    columnOf: (key) => (key === 'name' ? column : undefined),
    moveNext() {},
    movePrev() {},
    jumpTo: () => false,
    applyPickMany(cfg, items, context) {
      appliedCount += 1;
      cfg.onPickMany(items, context);
    },
  });
  return {
    suggest,
    singlePicks,
    manyPicks,
    appliedCount: () => appliedCount,
    cleanup() {
      suggest.closeSuggest();
      if (previousWindow === undefined) delete globalState.window;
      else globalState.window = previousWindow;
    },
  };
}

function keyEvent(init: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}): KeyboardEvent {
  return {
    key: init.key,
    code: init.key === ' ' ? 'Space' : init.key,
    ctrlKey: init.ctrlKey ?? false,
    metaKey: init.metaKey ?? false,
    shiftKey: init.shiftKey ?? false,
    preventDefault() {},
  } as KeyboardEvent;
}

async function flushSearch(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

test('结果到达发滚动请求；hover 只改高亮不发滚动请求；键盘导航发滚动请求', async () => {
  const { suggest, cleanup } = createHarness();
  try {
    suggest.activateWithKeyword('一', true);
    await flushSearch();
    assert.equal(suggest.sgOpen.value, true);
    assert.equal(suggest.sgItems.value.length, 3);
    assert.equal(suggest.sgHighlight.value, 0);
    const afterArrival = suggest.sgScrollRequest.value;
    assert.equal(afterArrival, 1);

    suggest.onHover(2);
    assert.equal(suggest.sgHighlight.value, 2);
    assert.equal(suggest.sgScrollRequest.value, afterArrival);

    suggest.onHover(9);
    assert.equal(suggest.sgHighlight.value, 2);
    assert.equal(suggest.sgScrollRequest.value, afterArrival);

    const down = {
      key: 'ArrowDown',
      shiftKey: false,
      preventDefault() {},
    } as KeyboardEvent;
    assert.equal(suggest.onKeydown(down), true);
    assert.equal(suggest.sgHighlight.value, 0);
    assert.equal(suggest.sgScrollRequest.value, afterArrival + 1);

    const up = {
      key: 'ArrowUp',
      shiftKey: false,
      preventDefault() {},
    } as KeyboardEvent;
    assert.equal(suggest.onKeydown(up), true);
    assert.equal(suggest.sgHighlight.value, 2);
    assert.equal(suggest.sgScrollRequest.value, afterArrival + 2);
  } finally {
    cleanup();
  }
});

test('noInitialHighlight 结果到达仍发滚动请求且保持 -1 高亮', async () => {
  const { suggest, cleanup } = createHarness(true);
  try {
    suggest.activateWithKeyword('一', true);
    await flushSearch();
    assert.equal(suggest.sgOpen.value, true);
    assert.equal(suggest.sgItems.value.length, 3);
    assert.equal(suggest.sgHighlight.value, -1);
    assert.equal(suggest.sgScrollRequest.value, 1);
  } finally {
    cleanup();
  }
});

test('同步搜索在同一轮内直接产出结果，不进入加载态', () => {
  const { suggest, cleanup } = createHarness();
  try {
    suggest.activateWithKeyword('一', true);
    assert.equal(suggest.sgOpen.value, true);
    assert.equal(suggest.sgLoading.value, false);
    assert.equal(suggest.sgItems.value.length, 3);
    assert.equal(suggest.sgHighlight.value, 0);
  } finally {
    cleanup();
  }
});

test('输入达到最小长度立即打开并清空旧结果，防抖结束后才写入新结果', async () => {
  const { suggest, cleanup } = createHarness();
  try {
    suggest.activateWithKeyword('一', true);
    assert.equal(suggest.sgItems.value.length, 3);

    suggest.onInput('二');
    assert.equal(suggest.sgOpen.value, true);
    assert.equal(suggest.sgLoading.value, true);
    assert.deepEqual(suggest.sgItems.value, []);
    assert.equal(suggest.sgKeyword.value, '二');
    assert.equal(suggest.sgHighlight.value, -1);

    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(suggest.sgLoading.value, true);
    assert.deepEqual(suggest.sgItems.value, []);

    await new Promise((resolve) => setTimeout(resolve, 160));
    await flushSearch();
    assert.equal(suggest.sgLoading.value, false);
    assert.equal(suggest.sgItems.value.length, 3);
    assert.equal(suggest.sgHighlight.value, 0);
  } finally {
    cleanup();
  }
});

test('both 配置默认单选，面板内切多选后按多选提交，重开恢复默认单选', () => {
  const { suggest, singlePicks, manyPicks, appliedCount, cleanup } = createBothHarness();
  try {
    suggest.activateWithKeyword('一', true);
    assert.equal(suggest.sgMode.value, 'single');
    suggest.toggleSelectedKey('a');
    assert.deepEqual(suggest.sgSelectedKeys.value, []);
    assert.equal(suggest.confirmMulti(), false);

    suggest.pickSuggest(0);
    assert.equal(singlePicks.length, 1);
    assert.equal(singlePicks[0]?.id, 'a');
    assert.equal(suggest.sgOpen.value, false);

    suggest.activateWithKeyword('一', true);
    assert.equal(suggest.sgMode.value, 'single');
    suggest.setMode('multiple');
    assert.equal(suggest.sgMode.value, 'multiple');
    suggest.toggleSelectedKey('b');
    suggest.toggleSelectedKey('a');
    assert.equal(suggest.confirmMulti(), true);
    assert.equal(appliedCount(), 1);
    assert.deepEqual(manyPicks[0]?.map((item) => item.id), ['a', 'b']);
    assert.equal(suggest.sgMode.value, 'single');

    suggest.activateWithKeyword('一', true);
    suggest.setMode('multiple');
    suggest.toggleSelectedKey('a');
    suggest.setMode('single');
    assert.deepEqual(suggest.sgSelectedKeys.value, []);
    assert.equal(suggest.confirmMulti(), false);
  } finally {
    cleanup();
  }
});

test('多选：普通空格与 Ctrl+Space 均不拦截，勾选后确认按结果顺序提交一次', async () => {
  const { suggest, picks, appliedCount, row, cleanup } = createMultipleHarness();
  try {
    suggest.activateWithKeyword('一', true);
    await flushSearch();
    assert.equal(suggest.sgOpen.value, true);
    assert.deepEqual(suggest.sgSelectedKeys.value, []);

    assert.equal(suggest.onKeydown(keyEvent({ key: ' ' })), false);
    assert.deepEqual(suggest.sgSelectedKeys.value, []);

    let ctrlPrevented = false;
    const ctrlSpace = {
      ...keyEvent({ key: ' ', ctrlKey: true }),
      preventDefault() {
        ctrlPrevented = true;
      },
    } as KeyboardEvent;
    assert.equal(suggest.onKeydown(ctrlSpace), false);
    assert.equal(ctrlPrevented, false);
    assert.deepEqual(suggest.sgSelectedKeys.value, []);

    let metaPrevented = false;
    const metaSpace = {
      ...keyEvent({ key: ' ', metaKey: true }),
      preventDefault() {
        metaPrevented = true;
      },
    } as KeyboardEvent;
    assert.equal(suggest.onKeydown(metaSpace), false);
    assert.equal(metaPrevented, false);
    assert.deepEqual(suggest.sgSelectedKeys.value, []);

    assert.equal(suggest.onKeydown(keyEvent({ key: 'ArrowDown' })), true);
    assert.equal(suggest.sgHighlight.value, 1);

    suggest.toggleSelectedKey('a');
    suggest.toggleSelectedKey('c');
    suggest.toggleSelectedKey('c');
    suggest.toggleSelectedKey('missing');
    assert.deepEqual(suggest.sgSelectedKeys.value, ['a']);
    suggest.toggleSelectedKey('c');
    assert.deepEqual(suggest.sgSelectedKeys.value, ['a', 'c']);
    suggest.onSelectedKeysChange(['c', 'bad', 'a', 'c']);
    assert.deepEqual(suggest.sgSelectedKeys.value, ['c', 'a']);

    assert.equal(suggest.confirmMulti(), true);
    assert.equal(suggest.sgOpen.value, false);
    assert.deepEqual(suggest.sgSelectedKeys.value, []);
    assert.equal(appliedCount(), 1);
    assert.equal(picks.length, 1);
    assert.deepEqual(
      picks[0]?.items.map((item) => item.id),
      ['a', 'c'],
    );
    assert.equal(picks[0]?.ctx.row, row);
    assert.equal(picks[0]?.ctx.rowKey, 'r1');
    assert.equal(picks[0]?.ctx.columnKey, 'name');
  } finally {
    cleanup();
  }
});

test('多选：0 项 Enter 不关闭不提交，有选中 Tab 确认，查询变化清空选择', async () => {
  const { suggest, picks, appliedCount, cleanup } = createMultipleHarness();
  try {
    suggest.activateWithKeyword('一', true);
    await flushSearch();
    assert.equal(suggest.onKeydown(keyEvent({ key: 'Enter' })), true);
    assert.equal(suggest.sgOpen.value, true);
    assert.equal(picks.length, 0);
    assert.equal(suggest.confirmMulti(), false);

    suggest.toggleSelectedKey('a');
    assert.deepEqual(suggest.sgSelectedKeys.value, ['a']);
    suggest.onInput('二');
    assert.deepEqual(suggest.sgSelectedKeys.value, []);
    assert.equal(suggest.sgOpen.value, true);

    await new Promise((resolve) => setTimeout(resolve, 0));
    await flushSearch();
    assert.equal(suggest.sgItems.value.length, 3);
    suggest.toggleSelectedKey('a');
    assert.deepEqual(suggest.sgSelectedKeys.value, ['a']);
    assert.equal(suggest.onKeydown(keyEvent({ key: 'Tab' })), true);
    assert.equal(suggest.sgOpen.value, false);
    assert.deepEqual(picks[0]?.items.map((item) => item.id), ['a']);
    assert.equal(picks.length, 1);
    assert.equal(appliedCount(), 1);

    suggest.activateWithKeyword('一', true);
    await flushSearch();
    suggest.toggleSelectedKey('a');
    suggest.onHover(2);
    suggest.toggleSelectedKey('c');
    assert.deepEqual(suggest.sgSelectedKeys.value, ['a', 'c']);
    suggest.closeSuggest();
    assert.deepEqual(suggest.sgSelectedKeys.value, []);
  } finally {
    cleanup();
  }
});

test('hover 仅在面板打开且索引有效时生效', async () => {
  const { suggest, cleanup } = createHarness();
  try {
    suggest.onHover(1);
    assert.equal(suggest.sgHighlight.value, -1);

    suggest.activateWithKeyword('一', true);
    await flushSearch();
    const before = suggest.sgScrollRequest.value;
    suggest.onHover(-1);
    assert.equal(suggest.sgHighlight.value, 0);
    suggest.onHover(3);
    assert.equal(suggest.sgHighlight.value, 0);
    assert.equal(suggest.sgScrollRequest.value, before);
  } finally {
    cleanup();
  }
});
