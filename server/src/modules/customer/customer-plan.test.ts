import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CUSTOMER_STATUS, ERR, LOG_ACTIONS, LOG_MODULES, normalizeForDup } from '@butler/api-contracts';
import type { CustomerUpdateDto } from '@butler/api-contracts';
import type { ProductSearchPlan } from '../product/item/product-search.js';
import { buildCustomerSearchText } from './customer-search-text.js';
import {
  CUSTOMER_BATCH_DELETE_RACE_MESSAGE,
  CUSTOMER_CAS,
  CUSTOMER_DELETE_RACE_MESSAGE,
  CUSTOMER_DUP_CREATE,
  CUSTOMER_DUP_UPDATE,
  CUSTOMER_IN_USE_MESSAGE,
  CUSTOMER_NOT_FOUND,
  customerAuditSnapshot,
  customerCreateLogEntry,
  customerDerivedColumns,
  customerEnsureLogEntry,
  customerUpdateLogEntry,
  nextCustomerSearchPhase,
  planCustomerUpdate,
  toCustomerCreateData,
  toCustomerDto,
  type CustomerUpdateBefore,
} from './customer-plan.js';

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

describe('客户文案与 CAS 常量单源', () => {
  it('NOT_FOUND 即 CAS.notFound（detail 与 CAS 同码同文案，不再散写两份）', () => {
    assert.deepEqual(CUSTOMER_CAS.notFound, CUSTOMER_NOT_FOUND);
    assert.deepEqual(CUSTOMER_NOT_FOUND, {
      code: ERR.CUSTOMER.NOT_FOUND,
      message: '客户不存在或已被删除',
    });
  });

  it('CAS.conflict 与两条撞名文案精确钉', () => {
    assert.deepEqual(CUSTOMER_CAS.conflict, {
      code: ERR.CUSTOMER.VERSION_CONFLICT,
      message: '该客户已被修改，请重新加载后再试',
    });
    assert.deepEqual(CUSTOMER_DUP_CREATE, {
      code: ERR.CUSTOMER.EXISTS,
      message: '客户名称已存在（含已停用客户）。请换一个名称，或到客户管理启用同名客户',
    });
    assert.deepEqual(CUSTOMER_DUP_UPDATE, {
      code: ERR.CUSTOMER.EXISTS,
      message: '客户名称已存在（含已停用客户）。请换一个名称，或到客户管理核对同名客户',
    });
  });

  it('删除拦截文案精确钉（单删中性句模板 / 单删竞态 / 批删竞态）', () => {
    assert.equal(
      CUSTOMER_IN_USE_MESSAGE('已有销售单'),
      '该客户已有销售单，无法删除；可改为停用（历史单据会保留）',
    );
    assert.equal(
      CUSTOMER_IN_USE_MESSAGE('已有退货单'),
      '该客户已有退货单，无法删除；可改为停用（历史单据会保留）',
    );
    assert.equal(CUSTOMER_DELETE_RACE_MESSAGE, '该客户刚产生关联单据，本次未删除，请刷新后重试');
    assert.equal(CUSTOMER_BATCH_DELETE_RACE_MESSAGE, '删除时该客户刚产生关联单据，本次删除未生效，请刷新后重试');
  });
});

describe('toCustomerCreateData', () => {
  it('新建恒启用：11 字段全量装配，缺省可空字段落 null，派生列随 name', () => {
    const data = toCustomerCreateData({ name: '华东机电', contact: '陈工', remark: '备注' });
    assert.deepEqual(
      { ...data, searchText: undefined, nameNorm: undefined },
      {
        name: '华东机电',
        status: CUSTOMER_STATUS.ENABLED,
        contact: '陈工',
        phone: null,
        address: null,
        email: null,
        wechat: null,
        taxNo: null,
        bankName: null,
        bankAccount: null,
        remark: '备注',
        searchText: undefined,
        nameNorm: undefined,
      },
    );
    assert.equal(data.nameNorm, normalizeForDup('华东机电'));
    assert.equal(
      data.searchText,
      buildCustomerSearchText({ name: '华东机电', contact: '陈工', phone: null }),
    );
  });

  it('ensure 形态：只传 name 也能装配（可空字段全落 null）', () => {
    const data = toCustomerCreateData({ name: '随手建客户' });
    assert.equal(data.status, CUSTOMER_STATUS.ENABLED);
    assert.equal(data.contact, null);
    assert.equal(data.phone, null);
    assert.equal(data.remark, null);
    assert.equal(data.nameNorm, normalizeForDup('随手建客户'));
  });
});

describe('toCustomerDto', () => {
  it('wire 映射：id 转字符串、createdAt 格式化字符串、11 字段透传', () => {
    const dto = toCustomerDto({
      id: 7n,
      name: '华东机电',
      status: 'disabled',
      contact: '陈工',
      phone: '13800000000',
      address: '杭州市',
      email: null,
      wechat: null,
      taxNo: null,
      bankName: null,
      bankAccount: null,
      remark: '老客户',
      createdAt: new Date('2026-12-05T10:20:30'),
      version: 2,
    });
    assert.equal(dto.id, '7');
    assert.equal(dto.name, '华东机电');
    assert.equal(dto.status, 'disabled');
    assert.equal(dto.contact, '陈工');
    assert.equal(dto.remark, '老客户');
    assert.equal(dto.version, 2);
    assert.match(dto.createdAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });
});

describe('客户审计四形', () => {
  const operator = { id: 1n, username: 'tester' };

  const fullRow = {
    id: 5n,
    name: '华东机电',
    status: CUSTOMER_STATUS.ENABLED,
    contact: '陈工',
    phone: '13800000000',
    address: null,
    email: null,
    wechat: null,
    taxNo: null,
    bankName: null,
    bankAccount: null,
    remark: '老客户',
    createdAt: new Date('2026-12-05T10:20:30'),
    version: 0,
  };

  it('create：快照基线 detail，module/action/targetDesc 钉', () => {
    const entry = customerCreateLogEntry(operator, fullRow);
    assert.equal(entry.module, LOG_MODULES.CUSTOMER);
    assert.equal(entry.action, LOG_ACTIONS.CUSTOMER_CREATE);
    assert.equal(entry.userId, 1n);
    assert.equal(entry.username, 'tester');
    assert.equal(entry.targetId, 5n);
    assert.equal(entry.targetDesc, '客户 华东机电');
    assert.deepEqual(entry.detail, { snapshot: customerAuditSnapshot(fullRow) });
  });

  it('ensure：随手建 targetDesc 带（随手建）后缀，action=ENSURE', () => {
    const entry = customerEnsureLogEntry(operator, fullRow);
    assert.equal(entry.module, LOG_MODULES.CUSTOMER);
    assert.equal(entry.action, LOG_ACTIONS.CUSTOMER_ENSURE);
    assert.equal(entry.targetDesc, '客户 华东机电（随手建）');
    assert.deepEqual(entry.detail, { snapshot: customerAuditSnapshot(fullRow) });
  });

  it('update：detail = casAuditDetail 只记真变维度', () => {
    const before = { ...BEFORE };
    const row = { ...fullRow, name: '华南机电', contact: '李工', version: 4 };
    const entry = customerUpdateLogEntry(operator, before, row, ['name', 'contact']);
    assert.equal(entry.module, LOG_MODULES.CUSTOMER);
    assert.equal(entry.action, LOG_ACTIONS.CUSTOMER_UPDATE);
    assert.equal(entry.targetId, 5n);
    assert.equal(entry.targetDesc, '客户 华南机电');
    assert.deepEqual(entry.detail, {
      changed: ['name', 'contact'],
      before: { name: '华东机电', contact: '陈工' },
      after: { name: '华南机电', contact: '李工' },
    });
  });

  it('customerAuditSnapshot 11 键基线', () => {
    const snapshot = customerAuditSnapshot({
      name: 'x',
      status: 'enabled',
      contact: null,
      phone: null,
      address: null,
      email: null,
      wechat: null,
      taxNo: null,
      bankName: null,
      bankAccount: null,
      remark: null,
    });
    assert.deepEqual(Object.keys(snapshot), [
      'name',
      'status',
      'contact',
      'phone',
      'address',
      'email',
      'wechat',
      'taxNo',
      'bankName',
      'bankAccount',
      'remark',
    ]);
  });
});

describe('nextCustomerSearchPhase（三阶段推进决策表）', () => {
  function planOf(parts: Partial<ProductSearchPlan>): ProductSearchPlan {
    return {
      q: '华东',
      words: [],
      phrases: [],
      rankExtra: { phrase: '', compact: '', codePrefixPattern: '' },
      looseWords: null,
      ...parts,
    };
  }

  const phrasePlan = planOf({
    words: ['华东'],
    phrases: [{ raw: '华东', compact: '华东' }],
  });
  const phraseNoWordPlan = planOf({
    words: [],
    phrases: [{ raw: '华东', compact: '华东' }],
  });
  const wordOnlyPlan = planOf({ words: ['huadong'] });
  const loosePlan = planOf({
    words: ['AB-CD', '机电'],
    phrases: [
      { raw: 'AB-CD', compact: 'ABCD' },
      { raw: '机电', compact: '机电' },
    ],
    looseWords: ['ab', 'cd', '机电'],
  });
  const looseNoPhrasePlan = planOf({ words: ['AB-CD'], phrases: [], looseWords: ['ab', 'cd'] });

  it('phrases 空 → 首相 fallback（不跑 precise）', () => {
    assert.equal(nextCustomerSearchPhase(wordOnlyPlan, []), 'fallback');
  });

  it('phrases 非空 → 首相 precise', () => {
    assert.equal(nextCustomerSearchPhase(phrasePlan, []), 'precise');
  });

  it('precise 有命中 → 停（回 precise 结果）', () => {
    assert.equal(
      nextCustomerSearchPhase(phrasePlan, [{ phase: 'precise', total: 3 }]),
      null,
    );
  });

  it('precise 空且 words 空 → 停在 precise（不发 fallback）', () => {
    assert.equal(
      nextCustomerSearchPhase(phraseNoWordPlan, [{ phase: 'precise', total: 0 }]),
      null,
    );
  });

  it('precise 空且 words 非空 → 推进 fallback', () => {
    assert.equal(
      nextCustomerSearchPhase(loosePlan, [{ phase: 'precise', total: 0 }]),
      'fallback',
    );
  });

  it('fallback 有命中 → 停（回 fallback 结果）', () => {
    assert.equal(
      nextCustomerSearchPhase(loosePlan, [
        { phase: 'precise', total: 0 },
        { phase: 'fallback', total: 2 },
      ]),
      null,
    );
  });

  it('fallback 空且 looseWords 为 null → 停（不跑 fallback-split）', () => {
    assert.equal(
      nextCustomerSearchPhase(wordOnlyPlan, [{ phase: 'fallback', total: 0 }]),
      null,
    );
  });

  it('fallback 空且 looseWords 非空 → 推进 fallback-split', () => {
    assert.equal(
      nextCustomerSearchPhase(loosePlan, [
        { phase: 'precise', total: 0 },
        { phase: 'fallback', total: 0 },
      ]),
      'fallback-split',
    );
  });

  it('fallback-split 已执行 → 终止（决策表自闭环，循环不空转）', () => {
    assert.equal(
      nextCustomerSearchPhase(loosePlan, [
        { phase: 'precise', total: 0 },
        { phase: 'fallback', total: 0 },
        { phase: 'fallback-split', total: 0 },
      ]),
      null,
    );
  });

  it('phrases 空直落 fallback 后同表推进：fallback 空且 looseWords 非空 → fallback-split', () => {
    assert.equal(
      nextCustomerSearchPhase(looseNoPhrasePlan, [{ phase: 'fallback', total: 0 }]),
      'fallback-split',
    );
  });
});
