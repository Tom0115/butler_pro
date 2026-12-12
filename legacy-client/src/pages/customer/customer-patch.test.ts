import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CUSTOMER_SAVE_FIELDS, type CustomerDto } from '@butler/api-contracts';
import { buildCustomerPatch, buildCustomerSave, type CustomerFormValues } from './customer-patch.js';

const values = (over: Partial<CustomerFormValues> = {}): CustomerFormValues => ({
  name: '甲公司',
  contact: '张三',
  phone: '13900001111',
  address: '人民路 1 号',
  email: 'a@b.c',
  wechat: 'wx1',
  taxNo: 'TAX1',
  bankName: '工行',
  bankAccount: '6222',
  remark: '备注',
  ...over,
});

const baseline = (over: Partial<CustomerDto> = {}): CustomerDto => ({
  id: '1',
  name: '甲公司',
  status: 'enabled',
  contact: '张三',
  phone: '13900001111',
  address: '人民路 1 号',
  email: 'a@b.c',
  wechat: 'wx1',
  taxNo: 'TAX1',
  bankName: '工行',
  bankAccount: '6222',
  remark: '备注',
  createdAt: '2026-01-01 00:00:00',
  version: 2,
  ...over,
});

test('全字段未变 → 空 patch（不发写请求、不涨版本）', () => {
  assert.deepEqual(buildCustomerPatch(baseline(), values()), {});
});

test('只改一个字段 → 只带该键（其余字段不用旧值覆盖他人改动）', () => {
  assert.deepEqual(buildCustomerPatch(baseline(), values({ contact: '李四' })), { contact: '李四' });
});

test('表单空串 = 清空（null），与基线有值比较后进 patch', () => {
  assert.deepEqual(buildCustomerPatch(baseline(), values({ wechat: '  ' })), { wechat: null });
});

test('trim 后与基线相同 → 不算改动（首尾空格不算变化）', () => {
  assert.deepEqual(buildCustomerPatch(baseline(), values({ name: '  甲公司  ' })), {});
});

test('多字段同时改 → 全部进 patch', () => {
  assert.deepEqual(buildCustomerPatch(baseline(), values({ name: '乙公司', remark: '回头客' })), {
    name: '乙公司',
    remark: '回头客',
  });
});

test('baseline 为 null（新建态）→ 返回整份 save', () => {
  const full = buildCustomerSave(values());
  assert.equal(Object.keys(full).length, CUSTOMER_SAVE_FIELDS.length);
  assert.deepEqual(buildCustomerPatch(null, values()), full);
});

test('save 字段面 = 契约 CUSTOMER_SAVE_FIELDS（映射漏行即红）', () => {
  assert.deepEqual(
    Object.keys(buildCustomerSave(values())).sort(),
    [...CUSTOMER_SAVE_FIELDS].sort(),
  );
});

test('CUSTOMER_SAVE_FIELDS 钉死为十个可编辑字段（契约漂移即红）', () => {
  assert.deepEqual(
    [...CUSTOMER_SAVE_FIELDS].sort(),
    ['address', 'bankAccount', 'bankName', 'contact', 'email', 'name', 'phone', 'remark', 'taxNo', 'wechat'],
  );
});
