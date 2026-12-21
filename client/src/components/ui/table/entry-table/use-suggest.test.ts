import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ref } from 'vue';
import { useSuggest } from './use-suggest';
import type { EntryActiveCell, EntryColumn, EntrySuggestConfig } from './types';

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
