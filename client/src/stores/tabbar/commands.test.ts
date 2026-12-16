import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createTabbarCommands, type TabbarCommandResult } from './commands';
import type { CloseExecution, ReloadStatus, TabbarInternal } from './internal';
import { createHomeTab, type TabDiscardTarget, type TabRecord } from './model';
import type { ClosePlanReady, RefreshPlanReady, TabPlanContext } from './plan';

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
  revision?: number;
  confirm?: boolean | Promise<boolean>;
  confirmThrows?: boolean;
  onConfirm?: (targets: readonly TabDiscardTarget[]) => void;
  closeResult?: (plan: ClosePlanReady) => CloseExecution;
  reloadResult?: (plan: RefreshPlanReady) => Promise<ReloadStatus>;
  navigate?: boolean | ((fullPath: string) => Promise<boolean>);
}

function harness(options: HarnessOptions = {}) {
  const events: string[] = [];
  const confirmed: (readonly TabDiscardTarget[])[] = [];
  const busy = new Set<string>();
  let context: TabPlanContext = {
    tabs: options.tabs ?? [createHomeTab(), tab('/a')],
    revision: options.revision ?? 1,
  };
  const store: TabbarInternal = {
    readContext: () => context,
    close(plan) {
      events.push(`store:close:${plan.fullPaths.join(',')}`);
      if (options.closeResult) return options.closeResult(plan);
      const closed = context.tabs.filter((item) => plan.fullPaths.includes(item.fullPath));
      return { status: 'closed', closed, jumpTo: null };
    },
    beginRefresh(identity) {
      events.push(`begin:${identity}`);
      if (busy.has(identity)) return false;
      busy.add(identity);
      return true;
    },
    endRefresh(identity) {
      events.push(`end:${identity}`);
      busy.delete(identity);
    },
    reload(plan) {
      events.push(`store:reload:${plan.fullPath}`);
      return options.reloadResult ? options.reloadResult(plan) : Promise.resolve('reloaded');
    },
  };
  const commands = createTabbarCommands({
    store,
    navigate: (fullPath) => {
      events.push(`navigate:${fullPath}`);
      if (typeof options.navigate === 'function') return options.navigate(fullPath);
      return Promise.resolve(options.navigate ?? true);
    },
    confirmDiscard: async (targets) => {
      events.push('confirm');
      confirmed.push(targets);
      options.onConfirm?.(targets);
      if (options.confirmThrows) throw new Error('dialog failed');
      if (typeof options.confirm === 'object') return await options.confirm;
      return options.confirm ?? true;
    },
    releaseGuards: (identities) => events.push(`release:${identities.join(',')}`),
  });
  return {
    commands,
    events,
    confirmed,
    setContext(next: TabPlanContext) {
      context = next;
    },
  };
}

describe('createTabbarCommands close input guards', () => {
  it('缺签、不可关、可关集合为空直接失败且不弹确认', async () => {
    const { commands, events } = harness({ tabs: [createHomeTab(), tab('/b')] });
    assert.deepEqual(await commands.closeTab('/ghost'), { ok: false, reason: 'missing', closed: [] });
    assert.deepEqual(await commands.closeTab('/home'), { ok: false, reason: 'unclosable', closed: [] });
    assert.deepEqual(await commands.closeOthers('/b'), { ok: false, reason: 'empty', closed: [] });
    assert.deepEqual(events, []);
    const onlyHome = harness({ tabs: [createHomeTab()] });
    assert.deepEqual(await onlyHome.commands.closeAll(), { ok: false, reason: 'empty', closed: [] });
    assert.deepEqual(onlyHome.events, []);
  });
});

describe('createTabbarCommands closeTab', () => {
  it('拒绝确认时不关闭、不释放守卫、不导航', async () => {
    const { commands, events } = harness({ confirm: false });
    const result = await commands.closeTab('/a');
    assert.deepEqual(result, { ok: false, reason: 'cancelled', closed: [] });
    assert.deepEqual(events, ['confirm']);
  });

  it('确认弹窗异常按取消处理', async () => {
    const { commands, events } = harness({ confirmThrows: true });
    const result = await commands.closeTab('/a');
    assert.deepEqual(result, { ok: false, reason: 'cancelled', closed: [] });
    assert.deepEqual(events, ['confirm']);
  });

  it('确认后精确关闭并释放实际销毁身份，再按需导航', async () => {
    const target = tab('/a');
    const next = createHomeTab();
    const { commands, events, confirmed } = harness({
      tabs: [createHomeTab(), target],
      closeResult: () => ({ status: 'closed', closed: [target], jumpTo: next }),
    });
    const result = await commands.closeTab('/a');
    assert.deepEqual(result, { ok: true, closed: [target] });
    assert.deepEqual(events, ['confirm', 'store:close:/a', 'release:/a', 'navigate:/home']);
    assert.deepEqual(confirmed, [[{ identity: '/a', label: '/a' }]]);
  });

  it('归一签按 tabKey 身份定位，确认与释放均使用归一身份与实体标题', async () => {
    const target = tab('/product/brand/edit?id=1', {
      tabKey: 'ProductBrandEdit',
      title: '品牌编辑',
      entity: '华为',
    });
    const { commands, events, confirmed } = harness({
      tabs: [createHomeTab(), target],
      closeResult: () => ({ status: 'closed', closed: [target], jumpTo: null }),
    });
    const result = await commands.closeTab('ProductBrandEdit');
    assert.equal(result.ok, true);
    assert.deepEqual(events, ['confirm', 'store:close:/product/brand/edit?id=1', 'release:ProductBrandEdit']);
    assert.deepEqual(confirmed, [[{ identity: 'ProductBrandEdit', label: '品牌编辑 · 华为' }]]);
  });

  it('关闭计划过期时不关闭、不释放守卫', async () => {
    const { commands, events } = harness({
      closeResult: () => ({ status: 'stale', closed: [], jumpTo: null }),
    });
    assert.deepEqual(await commands.closeTab('/a'), { ok: false, reason: 'stale', closed: [] });
    assert.deepEqual(events, ['confirm', 'store:close:/a']);
  });

  it('无变化结果按 empty 失败处理', async () => {
    const { commands, events } = harness({
      closeResult: () => ({ status: 'unchanged', closed: [], jumpTo: null }),
    });
    assert.deepEqual(await commands.closeTab('/a'), { ok: false, reason: 'empty', closed: [] });
    assert.deepEqual(events, ['confirm', 'store:close:/a']);
  });

  it('导航返回失败或抛错时返回 navigation-failed 且保留已关闭记录', async () => {
    const target = tab('/a');
    const next = createHomeTab();
    for (const navigate of [false, async () => Promise.reject(new Error('aborted'))]) {
      const { commands, events } = harness({
        tabs: [createHomeTab(), target],
        closeResult: () => ({ status: 'closed', closed: [target], jumpTo: next }),
        navigate,
      });
      const result = await commands.closeTab('/a');
      assert.deepEqual(result, { ok: false, reason: 'navigation-failed', closed: [target] });
      assert.equal(events.at(-1), 'navigate:/home');
    }
  });
});

describe('createTabbarCommands closeOthers / closeAll', () => {
  it('批量关闭聚合一次确认，目标与释放集合一致', async () => {
    const tabs = [
      createHomeTab(),
      tab('/a', { tabKey: 'edit', title: '编辑' }),
      tab('/b', { title: '目标' }),
      tab('/c', { title: '列表' }),
    ];
    const closed = [tabs[1] as TabRecord, tabs[3] as TabRecord];
    const target = tabs[2] as TabRecord;
    const { commands, events, confirmed } = harness({
      tabs,
      closeResult: () => ({ status: 'closed', closed, jumpTo: target }),
    });
    const result = await commands.closeOthers('/b');
    assert.equal(result.ok, true);
    assert.deepEqual(events, ['confirm', 'store:close:/a,/c', 'release:edit,/c', 'navigate:/b']);
    assert.deepEqual(confirmed, [
      [
        { identity: 'edit', label: '编辑' },
        { identity: '/c', label: '列表' },
      ],
    ]);
  });

  it('closeAll 仅关闭可关签并释放实际销毁身份', async () => {
    const tabs = [createHomeTab(), tab('/a', { tabKey: 'edit' }), tab('/b')];
    const closed = [tabs[1] as TabRecord, tabs[2] as TabRecord];
    const { commands, events } = harness({
      tabs,
      closeResult: () => ({ status: 'closed', closed, jumpTo: createHomeTab() }),
    });
    const result = await commands.closeAll();
    assert.equal(result.ok, true);
    assert.deepEqual(events, ['confirm', 'store:close:/a,/b', 'release:edit,/b', 'navigate:/home']);
  });
});

describe('createTabbarCommands refreshTab', () => {
  it('同一页签刷新占位先于确认，进行中直接 busy 且不再弹确认', async () => {
    const target = tab('/a');
    let resolveConfirm!: (value: boolean) => void;
    const confirm = new Promise<boolean>((resolve) => {
      resolveConfirm = resolve;
    });
    const { commands, events, confirmed } = harness({ tabs: [createHomeTab(), target], confirm });
    const first = commands.refreshTab('/a');
    assert.deepEqual(await commands.refreshTab('/a'), { ok: false, reason: 'busy', closed: [] });
    assert.deepEqual(events, ['begin:/a', 'confirm', 'begin:/a']);
    assert.equal(confirmed.length, 1);
    resolveConfirm(true);
    assert.deepEqual(await first, { ok: true, closed: [] });
    assert.equal(confirmed.length, 1);
    assert.deepEqual(events, ['begin:/a', 'confirm', 'begin:/a', 'release:/a', 'store:reload:/a', 'end:/a']);
  });

  it('缺签返回 missing 并释放占位', async () => {
    const { commands, events } = harness();
    assert.deepEqual(await commands.refreshTab('/ghost'), { ok: false, reason: 'missing', closed: [] });
    assert.deepEqual(events, ['begin:/ghost', 'end:/ghost']);
  });

  it('拒绝确认时释放占位且不释放守卫、不刷新', async () => {
    const target = tab('/a', { tabKey: 'edit' });
    const { commands, events } = harness({ tabs: [createHomeTab(), target], confirm: false });
    assert.deepEqual(await commands.refreshTab('edit'), { ok: false, reason: 'cancelled', closed: [] });
    assert.deepEqual(events, ['begin:edit', 'confirm', 'end:edit']);
  });

  it('确认期间状态变化导致计划过期时中止且不释放守卫', async () => {
    const target = tab('/a');
    const { commands, events, setContext } = harness({
      tabs: [createHomeTab(), target],
      onConfirm: () => setContext({ tabs: [createHomeTab(), target], revision: 2 }),
    });
    assert.deepEqual(await commands.refreshTab('/a'), { ok: false, reason: 'stale', closed: [] });
    assert.deepEqual(events, ['begin:/a', 'confirm', 'end:/a']);
  });

  it('确认后先释放守卫再重载，完成后解除占位', async () => {
    const target = tab('/a', { tabKey: 'edit' });
    const { commands, events } = harness({ tabs: [createHomeTab(), target] });
    assert.deepEqual(await commands.refreshTab('edit'), { ok: true, closed: [] });
    assert.deepEqual(events, ['begin:edit', 'confirm', 'release:edit', 'store:reload:/a', 'end:edit']);
  });

  it('重载抛出异常时返回 refresh-failed 并解除占位', async () => {
    const target = tab('/a');
    const { commands, events } = harness({
      tabs: [createHomeTab(), target],
      reloadResult: () => Promise.reject(new Error('kernel failed')),
    });
    const result: TabbarCommandResult = await commands.refreshTab('/a');
    assert.deepEqual(result, { ok: false, reason: 'refresh-failed', closed: [] });
    assert.deepEqual(events, ['begin:/a', 'confirm', 'release:/a', 'store:reload:/a', 'end:/a']);
  });
});
