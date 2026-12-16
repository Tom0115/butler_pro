import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { effectScope } from 'vue';
import { confirmTabCloseBatch, registerTabGuard, tabGuardKeyOf, tabGuardOf } from './tab-guard';

const openScopes: ReturnType<typeof effectScope>[] = [];

function withGuard(key: string, check: () => Promise<boolean>): void {
  const scope = effectScope();
  openScopes.push(scope);
  scope.run(() => registerTabGuard(key, check));
}

afterEach(() => {
  while (openScopes.length) openScopes.pop()?.stop();
});

describe('tabGuardKeyOf', () => {
  it('tabKey 优先，缺失退 fullPath', () => {
    assert.equal(tabGuardKeyOf('edit', '/a'), 'edit');
    assert.equal(tabGuardKeyOf(undefined, '/a'), '/a');
  });
});

describe('registerTabGuard', () => {
  it('注册后可查，作用域销毁即摘除', () => {
    withGuard('/a', async () => true);
    assert.equal(typeof tabGuardOf('/a'), 'function');
    openScopes.pop()?.stop();
    assert.equal(tabGuardOf('/a'), undefined);
  });

  it('同键重复注册后者覆盖前者', async () => {
    withGuard('/b', async () => false);
    withGuard('/b', async () => true);
    assert.equal(await tabGuardOf('/b')?.(), true);
  });
});

describe('confirmTabCloseBatch', () => {
  it('空列表与无守卫目标直接放行', async () => {
    assert.equal(await confirmTabCloseBatch([]), true);
    assert.equal(await confirmTabCloseBatch([{ fullPath: '/x' }, { fullPath: '/y', tabKey: 'k' }]), true);
  });

  it('任一拒绝即中止返回 false', async () => {
    withGuard('/a', async () => true);
    withGuard('/b', async () => false);
    const after: string[] = [];
    withGuard('/c', async () => {
      after.push('c');
      return true;
    });
    assert.equal(await confirmTabCloseBatch([{ fullPath: '/a' }, { fullPath: '/b' }, { fullPath: '/c' }]), false);
    assert.deepEqual(after, []);
  });

  it('tabKey 目标按键命中守卫', async () => {
    let hits = 0;
    withGuard('edit-key', async () => {
      hits += 1;
      return true;
    });
    assert.equal(await confirmTabCloseBatch([{ fullPath: '/edit?id=1', tabKey: 'edit-key' }]), true);
    assert.equal(hits, 1);
  });

  it('全部通过返回 true', async () => {
    withGuard('/a', async () => true);
    withGuard('/b', async () => true);
    assert.equal(await confirmTabCloseBatch([{ fullPath: '/a' }, { fullPath: '/b' }]), true);
  });
});
