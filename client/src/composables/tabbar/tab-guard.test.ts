import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { effectScope } from 'vue';
import {
  dirtyTabTargets,
  hasDirtyTabGuard,
  isTabDirty,
  registerTabGuard,
  tabReplacementTargetOf,
  unregisterTabGuards,
} from './tab-guard';

const openScopes: ReturnType<typeof effectScope>[] = [];

function scopedGuard(identity: string, isDirty: () => boolean): ReturnType<typeof effectScope> {
  const scope = effectScope();
  openScopes.push(scope);
  scope.run(() => registerTabGuard(identity, isDirty));
  return scope;
}

afterEach(() => {
  while (openScopes.length) openScopes.pop()?.stop();
});

describe('registerTabGuard', () => {
  it('按需读取脏态，作用域销毁即摘除', () => {
    let dirty = false;
    withGuard('/a', () => dirty);
    assert.equal(isTabDirty('/a'), false);
    dirty = true;
    assert.equal(isTabDirty('/a'), true);
    openScopes.pop()?.stop();
    assert.equal(isTabDirty('/a'), false);
    assert.equal(hasDirtyTabGuard(), false);
  });

  it('同键重复注册后者覆盖前者，旧作用域销毁不误删新守卫', () => {
    const first = scopedGuard('/b', () => false);
    const second = scopedGuard('/b', () => true);
    assert.equal(isTabDirty('/b'), true);
    first.stop();
    assert.equal(isTabDirty('/b'), true);
    second.stop();
    assert.equal(isTabDirty('/b'), false);
  });

  it('unregisterTabGuards 批量摘除且未知键安全', () => {
    withGuard('/a', () => true);
    withGuard('/b', () => true);
    unregisterTabGuards(['/a', '/ghost']);
    assert.equal(isTabDirty('/a'), false);
    assert.equal(isTabDirty('/b'), true);
  });
});

function withGuard(identity: string, isDirty: () => boolean): void {
  scopedGuard(identity, isDirty);
}

describe('dirtyTabTargets', () => {
  it('只收脏目标，按身份去重并保留首个标签', () => {
    withGuard('/a', () => true);
    withGuard('edit', () => false);
    const targets = [
      { identity: '/a', label: 'A' },
      { identity: '/b', label: 'B' },
      { identity: '/a', label: 'A2' },
      { identity: 'edit', label: '编辑' },
    ];
    assert.deepEqual(dirtyTabTargets(targets), [{ identity: '/a', label: 'A' }]);
  });

  it('无守卫或动作变为干净后直接放行', () => {
    let dirty = true;
    withGuard('edit', () => dirty);
    assert.deepEqual(dirtyTabTargets([{ identity: 'edit', label: '编辑' }]), [
      { identity: 'edit', label: '编辑' },
    ]);
    dirty = false;
    assert.deepEqual(dirtyTabTargets([{ identity: 'edit', label: '编辑' }]), []);
    assert.deepEqual(dirtyTabTargets([{ identity: '/ghost' }]), []);
  });
});

describe('hasDirtyTabGuard', () => {
  it('任一页签脏即提醒，全部干净后撤销', () => {
    let dirty = false;
    withGuard('/a', () => false);
    withGuard('/b', () => dirty);
    assert.equal(hasDirtyTabGuard(), false);
    dirty = true;
    assert.equal(hasDirtyTabGuard(), true);
    unregisterTabGuards(['/b']);
    assert.equal(hasDirtyTabGuard(), false);
  });
});

describe('tabReplacementTargetOf', () => {
  const tabs = [
    { fullPath: '/home' },
    { fullPath: '/product' },
    { fullPath: '/product/brand/edit?id=1', tabKey: 'ProductBrandEdit' },
    { fullPath: '/sale/new', tabKey: 'SaleNew' },
  ];

  it('普通路由与切换到已有页签不触发替换确认', () => {
    assert.equal(tabReplacementTargetOf({ fullPath: '/product', meta: { title: '商品管理' } }, tabs), null);
    assert.equal(
      tabReplacementTargetOf({ fullPath: '/sale/new', meta: { title: '销售开单', tabKey: 'SaleNew' } }, tabs),
      null,
    );
  });

  it('tabKey 首次打开与回访同一 fullPath 返回 null', () => {
    assert.equal(
      tabReplacementTargetOf({ fullPath: '/fresh/tab', meta: { title: '新页签', tabKey: 'Fresh' } }, tabs),
      null,
    );
    assert.equal(
      tabReplacementTargetOf({ fullPath: '/sale/new', meta: { title: '销售开单', tabKey: 'SaleNew' } }, tabs),
      null,
    );
  });

  it('同 tabKey 换 fullPath 命中已有签身份并带标题', () => {
    assert.deepEqual(
      tabReplacementTargetOf(
        { fullPath: '/product/brand/edit?id=2', meta: { title: '品牌编辑', tabKey: 'ProductBrandEdit' } },
        tabs,
      ),
      { identity: 'ProductBrandEdit', label: '品牌编辑' },
    );
  });

  it('保存后脏态归零，替换目标不再进入确认名单', () => {
    let dirty = true;
    withGuard('ProductBrandEdit', () => dirty);
    const target = tabReplacementTargetOf(
      { fullPath: '/product/brand/edit?id=2', meta: { title: '品牌编辑', tabKey: 'ProductBrandEdit' } },
      tabs,
    );
    assert.ok(target);
    assert.equal(dirtyTabTargets([target]).length, 1);
    dirty = false;
    assert.deepEqual(dirtyTabTargets([target]), []);
  });
});
