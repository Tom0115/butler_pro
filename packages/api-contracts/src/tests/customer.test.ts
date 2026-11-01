// 客户域文本卫生锁（2026-10-25 P3）：名称走 requiredTextField、可空字段走 nullableTextField 的三态
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CustomerSaveSchema } from '../customer.js';

test('客户保存：名称剥除+trim、空白可空字段归 null、脏值净化、缺省归 null', () => {
  const r = CustomerSaveSchema.parse({
    name: ' 张\u200B三 ',
    contact: ' 138\u200B0000 ',
    phone: '   ',
    remark: ' 老客\u200B户 ',
  });
  assert.equal(r.name, '张三');
  assert.equal(r.contact, '1380000');
  assert.equal(r.phone, null);
  assert.equal(r.remark, '老客户');
  assert.equal(CustomerSaveSchema.parse({ name: '李四' }).address, null);
  const bad = CustomerSaveSchema.safeParse({ name: '\u200B' });
  assert.ok(!bad.success && bad.error.issues.some((i) => i.message === '请输入客户名称'));
});
