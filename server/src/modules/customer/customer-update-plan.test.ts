import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CUSTOMER_STATUS, normalizeForDup } from '@butler/api-contracts';
import type { CustomerUpdateDto } from '@butler/api-contracts';
import { buildCustomerSearchText } from './customer-search-text.js';
import { customerDerivedColumns, planCustomerUpdate, type CustomerUpdateBefore } from './customer-update-plan.js';

const BEFORE: CustomerUpdateBefore = {
  name: '华东机电',
  status: CUSTOMER_STATUS.ENABLED,
  contact: '陈工',
  phone: '13800000000',
  address: '杭州市',
  email: null,
  wechat: null,
  taxNo: null,
  bankName: null,
  bankAccount: null,
  remark: '老客户',
};

function update(partial: Partial<CustomerUpdateDto>): CustomerUpdateDto {
  return { id: '1', version: 4, ...partial };
}

describe('planCustomerUpdate（客户编辑决策层）', () => {
  it('改名：patch 带 name + nameNorm + searchText（终态保留原联系人/电话）', () => {
    const plan = planCustomerUpdate(update({ name: '华南机电' }), BEFORE);
    assert.deepEqual(plan.changedFields, ['name']);
    assert.equal(plan.patch.name, '华南机电');
    assert.equal(plan.patch.nameNorm, normalizeForDup('华南机电'));
    assert.equal(
      plan.patch.searchText,
      buildCustomerSearchText({ name: '华南机电', contact: BEFORE.contact, phone: BEFORE.phone }),
    );
  });

  it('只改 contact：不写 nameNorm，searchText 按终态重算', () => {
    const plan = planCustomerUpdate(update({ contact: '李工' }), BEFORE);
    assert.deepEqual(plan.changedFields, ['contact']);
    assert.equal('nameNorm' in plan.patch, false);
    assert.equal(
      plan.patch.searchText,
      buildCustomerSearchText({ name: BEFORE.name, contact: '李工', phone: BEFORE.phone }),
    );
  });

  it('只改 phone：不写 nameNorm，searchText 按终态重算', () => {
    const plan = planCustomerUpdate(update({ phone: '13900000000' }), BEFORE);
    assert.deepEqual(plan.changedFields, ['phone']);
    assert.equal('nameNorm' in plan.patch, false);
    assert.equal(
      plan.patch.searchText,
      buildCustomerSearchText({ name: BEFORE.name, contact: BEFORE.contact, phone: '13900000000' }),
    );
  });

  it('contact 清空（null）：写 null 且 searchText 去旧联系人', () => {
    const plan = planCustomerUpdate(update({ contact: null }), BEFORE);
    assert.deepEqual(plan.changedFields, ['contact']);
    assert.equal(plan.patch.contact, null);
    assert.equal(
      plan.patch.searchText,
      buildCustomerSearchText({ name: BEFORE.name, contact: null, phone: BEFORE.phone }),
    );
  });

  it('改名+换电话组合：changedFields 顺序 = 契约字段序', () => {
    const plan = planCustomerUpdate(update({ name: '华北机电', phone: '13700000000' }), BEFORE);
    assert.deepEqual(plan.changedFields, ['name', 'phone']);
    assert.equal(plan.patch.nameNorm, normalizeForDup('华北机电'));
    assert.equal(
      plan.patch.searchText,
      buildCustomerSearchText({ name: '华北机电', contact: BEFORE.contact, phone: '13700000000' }),
    );
  });

  it('只改无派生字段（address）：patch 单键零派生列', () => {
    const plan = planCustomerUpdate(update({ address: '宁波市' }), BEFORE);
    assert.deepEqual(plan.changedFields, ['address']);
    assert.deepEqual(Object.keys(plan.patch), ['address']);
  });

  it('改状态：只写 status 一个键', () => {
    const plan = planCustomerUpdate(update({ status: CUSTOMER_STATUS.DISABLED }), BEFORE);
    assert.deepEqual(plan.changedFields, ['status']);
    assert.deepEqual(Object.keys(plan.patch), ['status']);
  });

  it('同名/同值提交不判变：patch 为空', () => {
    const plan = planCustomerUpdate(
      update({
        name: BEFORE.name,
        contact: BEFORE.contact,
        phone: BEFORE.phone,
        address: BEFORE.address,
        remark: BEFORE.remark,
        status: CUSTOMER_STATUS.ENABLED,
      }),
      BEFORE,
    );
    assert.deepEqual(plan.changedFields, []);
    assert.deepEqual(plan.patch, {});
  });

  it('全不变：空 patch 空 changedFields（casUpdate 走不写库分支的前提）', () => {
    const plan = planCustomerUpdate(update({}), BEFORE);
    assert.deepEqual(plan.changedFields, []);
    assert.deepEqual(plan.patch, {});
  });

  it('customerDerivedColumns 产出 nameNorm + searchText 双列', () => {
    assert.deepEqual(customerDerivedColumns({ name: '华东机电', contact: null, phone: null }), {
      nameNorm: normalizeForDup('华东机电'),
      searchText: buildCustomerSearchText({ name: '华东机电', contact: null, phone: null }),
    });
  });
});
