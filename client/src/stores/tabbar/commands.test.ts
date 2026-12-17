import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createTabbarCommands, type TabbarCommandResult } from './commands';
import type { CloseExecution, ReloadStatus, TabbarInternal } from './internal';
import { createHomeTab, isClosable, tabIdentityOf, type TabDiscardTarget, type TabRecord } from './model';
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
  confirm?: boolean | Promise<boolean>;
  confirmThrows?: boolean;
  onConfirm?: (targets: readonly TabDiscardTarget[]) => void;
  closeResult?: (plan: ClosePlanReady) => CloseExecution;
  reloadResult?: (plan: RefreshPlanReady) => Promise<ReloadStatus>;
  claimTaken?: boolean;
  navigate?: boolean | ((fullPath: string) => Promise<boolean>);
}

function harness(options: HarnessOptions = {}) {
  const events: string[] = [];
  const errors: Array<[string, unknown]> = [];
  const confirmed: (readonly TabDiscardTarget[])[] = [];
  const restored: TabRecord[][] = [];
  let context: TabPlanContext = {
    tabs: options.tabs ?? [createHomeTab(), tab('/a')],
  };
  const store: TabbarInternal = {
    readContext: () => context,
    close(plan) {
      events.push(`store:close:${plan.identities.join(',')}`);
      if (options.closeResult) return options.closeResult(plan);
      const closed = context.tabs.filter(
        (item) => plan.identities.includes(tabIdentityOf(item)) && isClosable(item),
      );
      return { status: 'closed', closed, jumpTo: null };
    },
    beginRefresh(identity) {
      events.push(`begin:${identity}`);
      if (options.claimTaken) return null;
      let settled = false;
      return {
        identity,
        async commit(plan) {
          if (settled) return 'stale';
          settled = true;
          events.push(`reload:${plan.fullPath}`);
          return options.reloadResult ? await options.reloadResult(plan) : Promise.resolve('reloaded');
        },
        cancel() {
          if (settled) return;
          settled = true;
          events.push(`cancel:${identity}`);
        },
      };
    },
    restoreTabs(closed) {
      events.push(`restore:${closed.map(tabIdentityOf).join(',')}`);
      restored.push([...closed]);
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
    onError: (origin, error) => errors.push([origin, error]),
  });
  return {
    commands,
    events,
    confirmed,
    errors,
    restored,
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

  it('确认弹窗异常按取消处理并上报错误', async () => {
    const { commands, events, errors } = harness({ confirmThrows: true });
    const result = await commands.closeTab('/a');
    assert.deepEqual(result, { ok: false, reason: 'cancelled', closed: [] });
    assert.deepEqual(events, ['confirm']);
    assert.equal(errors.length, 1);
    assert.equal(errors[0]?.[0], 'confirm');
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
    assert.deepEqual(events, ['confirm', 'store:close:ProductBrandEdit', 'release:ProductBrandEdit']);
    assert.deepEqual(confirmed, [[{ identity: 'ProductBrandEdit', label: '品牌编辑 · 华为' }]]);
  });

  it('确认期间事实失效时不关闭、不释放守卫、不触达 store', async () => {
    const target = tab('/a');
    const { commands, events, setContext } = harness({
      tabs: [createHomeTab(), target],
      onConfirm: () => setContext({ tabs: [createHomeTab()] }),
    });
    assert.deepEqual(await commands.closeTab('/a'), { ok: false, reason: 'stale', closed: [] });
    assert.deepEqual(events, ['confirm']);
  });

  it('store 执行层复核失败时按 stale 处理', async () => {
    const { commands, events } = harness({
      closeResult: () => ({ status: 'stale', closed: [], jumpTo: null }),
    });
    assert.deepEqual(await commands.closeTab('/a'), { ok: false, reason: 'stale', closed: [] });
    assert.deepEqual(events, ['confirm', 'store:close:/a']);
  });

  it('导航返回失败时回插补偿并返回 navigation-failed 且保留已关闭记录', async () => {
    const target = tab('/a');
    const next = createHomeTab();
    const { commands, events, restored } = harness({
      tabs: [createHomeTab(), target],
      closeResult: () => ({ status: 'closed', closed: [target], jumpTo: next }),
      navigate: false,
    });
    const result = await commands.closeTab('/a');
    assert.deepEqual(result, { ok: false, reason: 'navigation-failed', closed: [target] });
    assert.deepEqual(events, ['confirm', 'store:close:/a', 'release:/a', 'navigate:/home', 'restore:/a']);
    assert.deepEqual(restored, [[target]]);
  });

  it('导航抛错时同样回插补偿并上报错误', async () => {
    const target = tab('/a');
    const next = createHomeTab();
    const { commands, errors, restored } = harness({
      tabs: [createHomeTab(), target],
      closeResult: () => ({ status: 'closed', closed: [target], jumpTo: next }),
      navigate: async () => Promise.reject(new Error('aborted')),
    });
    const result = await commands.closeTab('/a');
    assert.deepEqual(result, { ok: false, reason: 'navigation-failed', closed: [target] });
    assert.deepEqual(restored, [[target]]);
    assert.equal(errors.length, 1);
    assert.equal(errors[0]?.[0], 'navigate');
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
    assert.deepEqual(events, ['confirm', 'store:close:edit,/c', 'release:edit,/c', 'navigate:/b']);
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
    assert.deepEqual(events, ['confirm', 'store:close:edit,/b', 'release:edit,/b', 'navigate:/home']);
  });
});

describe('createTabbarCommands single-flight', () => {
  it('进行中的关闭命令让后续命令直接 busy，不再弹确认', async () => {
    let resolveConfirm!: (value: boolean) => void;
    const confirm = new Promise<boolean>((resolve) => {
      resolveConfirm = resolve;
    });
    const { commands, events, confirmed } = harness({ confirm });
    const first = commands.closeTab('/a');
    assert.deepEqual(await commands.closeTab('/a'), { ok: false, reason: 'busy', closed: [] });
    assert.deepEqual(await commands.refreshTab('/a'), { ok: false, reason: 'busy', closed: [] });
    assert.equal(confirmed.length, 1);
    resolveConfirm(true);
    assert.equal((await first).ok, true);
    assert.deepEqual(events, ['confirm', 'store:close:/a', 'release:/a']);
  });
});

describe('createTabbarCommands refreshTab', () => {
  it('占位先于确认，进行中直接 busy 且不再弹确认', async () => {
    const target = tab('/a');
    let resolveConfirm!: (value: boolean) => void;
    const confirm = new Promise<boolean>((resolve) => {
      resolveConfirm = resolve;
    });
    const { commands, events, confirmed } = harness({ tabs: [createHomeTab(), target], confirm });
    const first = commands.refreshTab('/a');
    assert.deepEqual(await commands.refreshTab('/a'), { ok: false, reason: 'busy', closed: [] });
    assert.equal(confirmed.length, 1);
    resolveConfirm(true);
    assert.deepEqual(await first, { ok: true, closed: [] });
    assert.equal(confirmed.length, 1);
    assert.deepEqual(events, ['begin:/a', 'confirm', 'release:/a', 'reload:/a']);
  });

  it('缺签返回 missing 并释放占位', async () => {
    const { commands, events } = harness();
    assert.deepEqual(await commands.refreshTab('/ghost'), { ok: false, reason: 'missing', closed: [] });
    assert.deepEqual(events, ['begin:/ghost', 'cancel:/ghost']);
  });

  it('拒绝确认时释放占位且不释放守卫、不刷新', async () => {
    const target = tab('/a', { tabKey: 'edit' });
    const { commands, events } = harness({ tabs: [createHomeTab(), target], confirm: false });
    assert.deepEqual(await commands.refreshTab('edit'), { ok: false, reason: 'cancelled', closed: [] });
    assert.deepEqual(events, ['begin:edit', 'confirm', 'cancel:edit']);
  });

  it('确认期间路径事实失效时中止且不释放守卫', async () => {
    const target = tab('/a', { tabKey: 'edit' });
    const { commands, events, setContext } = harness({
      tabs: [createHomeTab(), target],
      onConfirm: () => setContext({ tabs: [createHomeTab(), tab('/a?x=1', { tabKey: 'edit' })] }),
    });
    assert.deepEqual(await commands.refreshTab('edit'), { ok: false, reason: 'stale', closed: [] });
    assert.deepEqual(events, ['begin:edit', 'confirm', 'cancel:edit']);
  });

  it('确认后先释放守卫再重载，占位由 claim 终态释放', async () => {
    const target = tab('/a', { tabKey: 'edit' });
    const { commands, events } = harness({ tabs: [createHomeTab(), target] });
    assert.deepEqual(await commands.refreshTab('edit'), { ok: true, closed: [] });
    assert.deepEqual(events, ['begin:edit', 'confirm', 'release:edit', 'reload:/a']);
  });

  it('重载抛出异常时返回 refresh-failed 并释放占位与上报错误', async () => {
    const target = tab('/a');
    const { commands, events, errors } = harness({
      tabs: [createHomeTab(), target],
      reloadResult: () => Promise.reject(new Error('kernel failed')),
    });
    const result: TabbarCommandResult = await commands.refreshTab('/a');
    assert.deepEqual(result, { ok: false, reason: 'refresh-failed', closed: [] });
    assert.deepEqual(events, ['begin:/a', 'confirm', 'release:/a', 'reload:/a']);
    assert.equal(errors.length, 1);
    assert.equal(errors[0]?.[0], 'refresh');
  });

  it('占位已被占用时直接 busy', async () => {
    const { commands, events } = harness({ claimTaken: true });
    assert.deepEqual(await commands.refreshTab('/a'), { ok: false, reason: 'busy', closed: [] });
    assert.deepEqual(events, ['begin:/a']);
  });

  it('重载返回 stale 或 missing 时按失败处理', async () => {
    const stale = harness({
      reloadResult: () => Promise.resolve('stale'),
    });
    assert.deepEqual(await stale.commands.refreshTab('/a'), { ok: false, reason: 'stale', closed: [] });
    const missing = harness({
      reloadResult: () => Promise.resolve('missing'),
    });
    assert.deepEqual(await missing.commands.refreshTab('/a'), { ok: false, reason: 'missing', closed: [] });
  });
});
