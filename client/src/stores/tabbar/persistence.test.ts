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
    { fullPath: '/dashboard', cacheName: 'Dashboard', title: '仪表盘', affix: true },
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

  it('形状不对（缺字段/非数组）返回 null', () => {
    const badTabs = memoryStorage({ [TABBAR_STORAGE_KEY]: JSON.stringify({ v: 1, tabs: [{ fullPath: '/x' }] }) });
    assert.equal(loadTabs(badTabs), null);
    const notArray = memoryStorage({ [TABBAR_STORAGE_KEY]: JSON.stringify({ v: 1, tabs: 'nope' }) });
    assert.equal(loadTabs(notArray), null);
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
