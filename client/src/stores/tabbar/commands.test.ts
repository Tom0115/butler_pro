import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createTabbarCommands, type TabbarCommandsStore } from './commands';
import { createHomeTab, tabIdentityOf, tabTitleOf, type TabDiscardTarget, type TabRecord } from './model';

function tab(fullPath: string, extra: Partial<TabRecord> = {}): TabRecord {
  return {
    fullPath,
    cacheName: extra.cacheName ?? fullPath,
    title: extra.title ?? fullPath,
    affix: extra.affix ?? false,
    ...extra,
  };
}

interface HarnessOptions {
  tabs?: TabRecord[];
  next?: TabRecord | null;
  confirm?: boolean;
  refresh?: (fullPath: string) => Promise<void>;
}

function harness(options: HarnessOptions = {}) {
  const events: string[] = [];
  const confirmed: (readonly TabDiscardTarget[])[] = [];
  const store: TabbarCommandsStore = {
    tabs: options.tabs ?? [createHomeTab(), tab('/a')],
    closeTab(fullPath) {
      events.push(`store:closeTab:${fullPath}`);
      return options.next ?? null;
    },
    closeOthers(fullPath) {
      events.push(`store:closeOthers:${fullPath}`);
      return options.next ?? null;
    },
    closeAll() {
      events.push('store:closeAll');
      return options.next ?? null;
    },
    refresh(fullPath) {
      events.push(`store:refresh:${fullPath}`);
      return options.refresh ? options.refresh(fullPath) : Promise.resolve();
    },
  };
  const commands = createTabbarCommands({
    store,
    navigate: (fullPath) => events.push(`navigate:${fullPath}`),
    confirmDiscard: async (targets) => {
      events.push('confirm');
      confirmed.push(targets);
      return options.confirm ?? true;
    },
    releaseGuards: (identities) => events.push(`release:${identities.join(',')}`),
  });
  return { commands, events, confirmed };
}

describe('createTabbarCommands.closeTab', () => {
  it('首页签不可关且不询问', async () => {
    const { commands, events, confirmed } = harness({ tabs: [createHomeTab()] });
    assert.equal(await commands.closeTab(createHomeTab()), false);
    assert.deepEqual(events, []);
    assert.deepEqual(confirmed, []);
  });

  it('拒绝确认时不关签、不释放守卫、不导航', async () => {
    const target = tab('/a');
    const { commands, events } = harness({ tabs: [createHomeTab(), target], confirm: false });
    assert.equal(await commands.closeTab(target), false);
    assert.deepEqual(events, ['confirm']);
  });

  it('确认后关签、释放守卫并按需导航', async () => {
    const target = tab('/a');
    const { commands, events, confirmed } = harness({
      tabs: [createHomeTab(), target],
      next: createHomeTab(),
    });
    assert.equal(await commands.closeTab(target), true);
    assert.deepEqual(events, ['confirm', 'store:closeTab:/a', 'release:/a', 'navigate:/home']);
    assert.deepEqual(confirmed, [[{ identity: '/a', label: '/a' }]]);
  });

  it('归一签按 tabKey 上报身份与标题实体，关后台签不导航', async () => {
    const target = tab('/product/brand/edit?id=1', {
      tabKey: 'ProductBrandEdit',
      title: '品牌编辑',
      entity: '华为',
    });
    const { commands, events, confirmed } = harness({ tabs: [createHomeTab(), target], next: null });
    assert.equal(await commands.closeTab(target), true);
    assert.deepEqual(confirmed, [[{ identity: 'ProductBrandEdit', label: '品牌编辑 · 华为' }]]);
    assert.deepEqual(events, ['confirm', 'store:closeTab:/product/brand/edit?id=1', 'release:ProductBrandEdit']);
  });
});

describe('createTabbarCommands.closeOthers', () => {
  it('目标签不存在直接拒绝', async () => {
    const { commands, events, confirmed } = harness();
    assert.equal(await commands.closeOthers('/ghost'), false);
    assert.deepEqual(events, []);
    assert.deepEqual(confirmed, []);
  });

  it('批量关闭聚合一次确认，仅包含可关的其他签', async () => {
    const tabs = [
      createHomeTab(),
      tab('/a', { tabKey: 'edit', title: '编辑' }),
      tab('/b', { title: '目标' }),
      tab('/c', { title: '列表' }),
    ];
    const { commands, events, confirmed } = harness({ tabs, next: tab('/b') });
    assert.equal(await commands.closeOthers('/b'), true);
    assert.deepEqual(events, [
      'confirm',
      'store:closeOthers:/b',
      'release:edit,/c',
      'navigate:/b',
    ]);
    assert.deepEqual(confirmed, [
      [
        { identity: 'edit', label: '编辑' },
        { identity: '/c', label: '列表' },
      ],
    ]);
  });

  it('拒绝批量确认时不动 store 且不导航', async () => {
    const tabs = [createHomeTab(), tab('/a'), tab('/b')];
    const { commands, events } = harness({ tabs, confirm: false, next: tab('/b') });
    assert.equal(await commands.closeOthers('/b'), false);
    assert.deepEqual(events, ['confirm']);
  });
});

describe('createTabbarCommands.closeAll', () => {
  it('全部可关签聚合一次确认，一次关闭并释放', async () => {
    const tabs = [createHomeTab(), tab('/a', { tabKey: 'edit' }), tab('/b')];
    const { commands, events, confirmed } = harness({ tabs, next: createHomeTab() });
    assert.equal(await commands.closeAll(), true);
    assert.deepEqual(events, ['confirm', 'store:closeAll', 'release:edit,/b', 'navigate:/home']);
    assert.equal(confirmed.length, 1);
    assert.deepEqual(confirmed[0], [
      { identity: 'edit', label: '/a' },
      { identity: '/b', label: '/b' },
    ]);
  });

  it('拒绝时不关闭任何页签', async () => {
    const tabs = [createHomeTab(), tab('/a')];
    const { commands, events } = harness({ tabs, confirm: false });
    assert.equal(await commands.closeAll(), false);
    assert.deepEqual(events, ['confirm']);
  });
});

describe('createTabbarCommands.refreshTab', () => {
  it('拒绝确认时不刷新不释放守卫', async () => {
    const target = tab('/a', { tabKey: 'edit' });
    const { commands, events } = harness({ tabs: [createHomeTab(), target], confirm: false });
    assert.equal(await commands.refreshTab(target), false);
    assert.deepEqual(events, ['confirm']);
    assert.equal(commands.refreshing.value, false);
  });

  it('确认后先释放守卫再刷新，完成后解除刷新锁', async () => {
    const target = tab('/a', { tabKey: 'edit' });
    const { commands, events } = harness({ tabs: [createHomeTab(), target] });
    assert.equal(await commands.refreshTab(target), true);
    assert.deepEqual(events, ['confirm', 'release:edit', 'store:refresh:/a']);
    assert.equal(commands.refreshing.value, false);
  });

  it('刷新进行中拒绝并发第二次刷新', async () => {
    const target = tab('/a');
    let startRefresh!: () => void;
    let finishRefresh!: () => void;
    const started = new Promise<void>((resolve) => {
      startRefresh = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      finishRefresh = resolve;
    });
    const { commands, events } = harness({
      tabs: [createHomeTab(), target],
      refresh: async () => {
        startRefresh();
        await gate;
      },
    });
    const first = commands.refreshTab(target);
    await started;
    assert.equal(commands.refreshing.value, true);
    assert.equal(await commands.refreshTab(target), false);
    assert.equal(events.filter((event) => event === 'confirm').length, 1);
    finishRefresh();
    assert.equal(await first, true);
    assert.equal(commands.refreshing.value, false);
    assert.deepEqual(events, ['confirm', 'release:/a', 'store:refresh:/a']);
  });
});

describe('tab identity helpers', () => {
  it('身份优先 tabKey，标题拼接实体', () => {
    const target = tab('/product/brand/edit?id=1', {
      tabKey: 'ProductBrandEdit',
      title: '品牌编辑',
      entity: '华为',
    });
    assert.equal(tabIdentityOf(target), 'ProductBrandEdit');
    assert.equal(tabIdentityOf(tab('/a')), '/a');
    assert.equal(tabTitleOf(target), '品牌编辑 · 华为');
  });
});
