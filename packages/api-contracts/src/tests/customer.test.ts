// 客户域文本卫生锁（2026-10-25 P3）：名称走 requiredTextField、可空字段走 nullableTextField 的三态
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CustomerSaveSchema } from '../customer.js';

test('客户保存：名称剥除+trim、空白可空字段归 null、脏值净化、缺省为 undefined', () => {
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
  assert.equal(CustomerSaveSchema.parse({ name: '李四' }).address, undefined);
  const bad = CustomerSaveSchema.safeParse({ name: '\u200B' });
  assert.ok(!bad.success && bad.error.issues.some((i) => i.message === '请输入客户名称'));
});

test('客户保存：机器值（电话/税号/微信/账号/邮箱）去全部空白', () => {
  const r = CustomerSaveSchema.parse({
    name: '王五',
    phone: ' 138 0000 0000 ',
    taxNo: '91 1101 00MA 123',
    wechat: 'wx id',
    bankAccount: '6222 0000 1111 2222',
    email: 'a @b.com',
  });
  assert.equal(r.phone, '13800000000');
  assert.equal(r.taxNo, '91110100MA123');
  assert.equal(r.wechat, 'wxid');
  assert.equal(r.bankAccount, '6222000011112222');
  assert.equal(r.email, 'a@b.com');
});
