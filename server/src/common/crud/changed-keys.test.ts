import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { changedKeys } from './changed-keys.js';

describe('changedKeys', () => {
  const fields = ['name', 'contact', 'status'] as const;

  it('undefined = 不改：不入集', () => {
    const changed = changedKeys(fields, { contact: '李四' }, { name: '甲', contact: '张三' });
    assert.deepEqual([...changed], ['contact']);
  });

  it('null 对有值 = 清空：入集', () => {
    const changed = changedKeys(fields, { contact: null }, { name: '甲', contact: '张三' });
    assert.deepEqual([...changed], ['contact']);
  });

  it('值相同不入集（null 对 null 同样不算改动）', () => {
    const changed = changedKeys(fields, { name: '甲', contact: null }, { name: '甲', contact: null });
    assert.deepEqual([...changed], []);
  });

  it('顺序跟随字段清单，可用 has 判定', () => {
    const changed = changedKeys(fields, { status: 'disabled', name: '乙' }, { name: '甲', status: 'enabled' });
    assert.deepEqual([...changed], ['name', 'status']);
    assert.ok(changed.has('status') && !changed.has('contact'));
  });
});
