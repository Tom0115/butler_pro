import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { avatarTextOf, displayNameOf } from './user-display';

describe('user-display', () => {
  it('显示名优先 name，其次 username，最后回退用户', () => {
    assert.equal(displayNameOf({ name: '  管理员 ', username: 'admin' }), '管理员');
    assert.equal(displayNameOf({ name: '   ', username: ' admin ' }), 'admin');
    assert.equal(displayNameOf({ name: '', username: '' }), '用户');
    assert.equal(displayNameOf(null), '用户');
    assert.equal(displayNameOf(undefined), '用户');
  });

  it('头像字符取显示名首码点并转大写', () => {
    assert.equal(avatarTextOf({ name: '管理员', username: 'admin' }), '管');
    assert.equal(avatarTextOf({ name: '', username: 'cashier' }), 'C');
    assert.equal(avatarTextOf({ name: '😀门店', username: 'shop' }), '😀');
    assert.equal(avatarTextOf(null), null);
    assert.equal(avatarTextOf({ name: '', username: '' }), null);
  });
});
