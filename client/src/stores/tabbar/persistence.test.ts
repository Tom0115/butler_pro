import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadTabs, saveTabs, TABBAR_STORAGE_KEY, type TabbarStorage } from './persistence';
import type { TabRecord } from './model';

function memoryStorage(initial: Record<string, string> = {}): TabbarStorage & { dump(): Record<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    dump: () => Object.fromEntries(map),
  };
}

function sampleTabs(): TabRecord[] {
  return [
    { fullPath: '/home', cacheName: 'Home', title: '首页', affix: true },
    { fullPath: '/product', cacheName: 'Product', title: '商品管理', affix: false },
    { fullPath: '/sale/new?customer=1', cacheName: 'SaleNew', title: '销售开单', affix: false, tabKey: 'sale-new' },
  ];
}

describe('tabbar persistence', () => {
  it('保存后原样读回（含 tabKey）', () => {
    const storage = memoryStorage();
    saveTabs(storage, sampleTabs());
    assert.deepEqual(loadTabs(storage), sampleTabs());
    assert.equal(JSON.parse(storage.dump()[TABBAR_STORAGE_KEY] ?? '')?.v, 1);
  });

  it('空存储返回 null', () => {
    assert.equal(loadTabs(memoryStorage()), null);
  });

  it('损坏 JSON 返回 null 不抛错', () => {
    assert.equal(loadTabs(memoryStorage({ [TABBAR_STORAGE_KEY]: '{oops' })), null);
  });

  it('版本不匹配返回 null', () => {
    const storage = memoryStorage({ [TABBAR_STORAGE_KEY]: JSON.stringify({ v: 99, tabs: sampleTabs() }) });
    assert.equal(loadTabs(storage), null);
  });

  it('非数组 tabs 返回 null', () => {
    const notArray = memoryStorage({ [TABBAR_STORAGE_KEY]: JSON.stringify({ v: 1, tabs: 'nope' }) });
    assert.equal(loadTabs(notArray), null);
  });

  it('坏条目逐条丢弃，好条目保留', () => {
    const storage = memoryStorage({
      [TABBAR_STORAGE_KEY]: JSON.stringify({
        v: 1,
        tabs: [
          { fullPath: '/a', cacheName: 'A', title: 'A', affix: false },
          { fullPath: '/x', cacheName: 'X', affix: false },
          { fullPath: '', cacheName: 'B', title: 'B', affix: false },
          { fullPath: '/k', cacheName: 'K', title: 'K', affix: false, tabKey: 42 },
          { fullPath: '/e', cacheName: 'E', title: 'E', affix: false, entity: 7 },
          { fullPath: '/c', cacheName: 'C', title: 'C', affix: 'yes' },
          { fullPath: '/b', cacheName: 'B', title: 'B', affix: false },
        ],
      }),
    });
    assert.deepEqual(
      loadTabs(storage)?.map((tab) => tab.fullPath),
      ['/a', '/b'],
    );
  });

  it('全部条目坏时返回空数组', () => {
    const storage = memoryStorage({
      [TABBAR_STORAGE_KEY]: JSON.stringify({ v: 1, tabs: [{ fullPath: '/x' }] }),
    });
    assert.deepEqual(loadTabs(storage), []);
  });

  it('storage 抛错时读写都静默降级', () => {
    const hostile: TabbarStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    assert.equal(loadTabs(hostile), null);
    assert.doesNotThrow(() => saveTabs(hostile, sampleTabs()));
  });
});
