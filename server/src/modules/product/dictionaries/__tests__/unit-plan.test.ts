import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ERR, LOG_ACTIONS, LOG_MODULES, UNIT_STATUS, normalizeForDup } from '@butler/api-contracts';
import type { UnitUpdateDto } from '@butler/api-contracts';
import {
  UNIT_BATCH_DELETE_RACE_MESSAGE,
  UNIT_CAS,
  UNIT_DELETE_RACE_MESSAGE,
  UNIT_DUP_CREATE,
  UNIT_DUP_UPDATE,
  UNIT_IN_USE_MESSAGE,
  UNIT_IN_USE_REASON,
  UNIT_NOT_FOUND,
  planUnitUpdate,
  toUnitCreateData,
  toUnitDto,
  unitAuditSnapshot,
  unitCreateLogEntry,
  unitUpdateLogEntry,
  type UnitUpdateBefore,
} from '../unit-plan.js';

const BEFORE: UnitUpdateBefore = { name: '台', status: UNIT_STATUS.ENABLED };

function update(partial: Partial<UnitUpdateDto>): UnitUpdateDto {
  return { id: '1', version: 2, ...partial };
}

describe('planUnitUpdate（单位编辑决策层）', () => {
  it('改名：changedFields 只含 name，patch 携带 nameNorm', () => {
    const plan = planUnitUpdate(update({ name: '箱' }), BEFORE);
    assert.deepEqual(plan.changedFields, ['name']);
    assert.equal(plan.patch.name, '箱');
    assert.equal(plan.patch.nameNorm, normalizeForDup('箱'));
  });

  it('同名提交不判变：patch 为空', () => {
    const plan = planUnitUpdate(update({ name: BEFORE.name }), BEFORE);
    assert.deepEqual(plan.changedFields, []);
    assert.deepEqual(plan.patch, {});
  });

  it('改状态：只写 status 一个键', () => {
    const plan = planUnitUpdate(update({ status: UNIT_STATUS.DISABLED }), BEFORE);
    assert.deepEqual(plan.changedFields, ['status']);
    assert.deepEqual(Object.keys(plan.patch), ['status']);
    assert.equal(plan.patch.status, UNIT_STATUS.DISABLED);
  });

  it('状态同值不判变', () => {
    const plan = planUnitUpdate(update({ status: UNIT_STATUS.ENABLED }), BEFORE);
    assert.deepEqual(plan.changedFields, []);
    assert.deepEqual(plan.patch, {});
  });

  it('组合变更：changedFields 顺序 = 契约字段序，派生列只随 name', () => {
    const plan = planUnitUpdate(update({ status: UNIT_STATUS.DISABLED, name: '米' }), BEFORE);
    assert.deepEqual(plan.changedFields, ['name', 'status']);
    assert.equal(Object.keys(plan.patch).length, 3);
    assert.deepEqual(
      { name: plan.patch.name, nameNorm: plan.patch.nameNorm, status: plan.patch.status },
      { name: '米', nameNorm: normalizeForDup('米'), status: UNIT_STATUS.DISABLED },
    );
  });

  it('只改状态不触发 nameNorm 重建', () => {
    const plan = planUnitUpdate(update({ status: UNIT_STATUS.DISABLED }), BEFORE);
    assert.equal('nameNorm' in plan.patch, false);
  });

  it('全不变：空 patch 空 changedFields（casUpdate 走不写库分支的前提）', () => {
    const plan = planUnitUpdate(update({}), BEFORE);
    assert.deepEqual(plan.changedFields, []);
    assert.deepEqual(plan.patch, {});
  });
});

describe('单位文案与 CAS 常量单源', () => {
  it('NOT_FOUND 即 CAS.notFound（detail 与 CAS 同码同文案，不再散写两份）', () => {
    assert.deepEqual(UNIT_CAS.notFound, UNIT_NOT_FOUND);
    assert.deepEqual(UNIT_NOT_FOUND, {
      code: ERR.DICTIONARY.UNIT_NOT_FOUND,
      message: '单位不存在或已被删除',
    });
  });

  it('CAS.conflict 与两条撞名文案精确钉', () => {
    assert.deepEqual(UNIT_CAS.conflict, {
      code: ERR.DICTIONARY.UNIT_VERSION_CONFLICT,
      message: '该单位已被他人修改，请刷新后重试',
    });
    assert.deepEqual(UNIT_DUP_CREATE, {
      code: ERR.DICTIONARY.UNIT_EXISTS,
      message: '单位名称已存在；若属已停用的单位，请在单位管理中取消「隐藏停用单位」后启用',
    });
    assert.deepEqual(UNIT_DUP_UPDATE, {
      code: ERR.DICTIONARY.UNIT_EXISTS,
      message: '单位名称已存在（停用档同样占用名称）；请换一个名称，或到单位管理核对同名档案',
    });
  });

  it('删除拦截文案精确钉（单删中性句 / 单删竞态 / 批删竞态 / 引用原因）', () => {
    assert.equal(UNIT_IN_USE_MESSAGE, '该单位已被商品引用，无法删除');
    assert.equal(UNIT_DELETE_RACE_MESSAGE, '删除瞬间有商品挂上了该单位，本次未删除，请刷新后重试');
    assert.equal(UNIT_BATCH_DELETE_RACE_MESSAGE, '删除瞬间有商品挂上了引用，本次未删除任何单位，请刷新后重试');
    assert.equal(UNIT_IN_USE_REASON, '已被商品引用');
  });
});

describe('toUnitCreateData', () => {
  it('新建恒启用：nameNorm 随 name', () => {
    assert.deepEqual(toUnitCreateData({ name: '台' }), {
      name: '台',
      nameNorm: normalizeForDup('台'),
      status: UNIT_STATUS.ENABLED,
    });
  });
});

describe('toUnitDto', () => {
  it('wire 映射：id 转字符串、createdAt 格式化字符串、status 透传', () => {
    const dto = toUnitDto({
      id: 7n,
      name: '台',
      status: 'disabled',
      createdAt: new Date('2026-12-05T10:20:30'),
      version: 2,
    });
    assert.equal(dto.id, '7');
    assert.equal(dto.name, '台');
    assert.equal(dto.status, 'disabled');
    assert.equal(dto.version, 2);
    assert.match(dto.createdAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });
});

describe('单位审计三形', () => {
  const operator = { id: 1n, username: 'tester' };

  it('create：快照基线 detail，module/action/targetDesc 钉', () => {
    const entry = unitCreateLogEntry(operator, {
      id: 5n,
      name: '台',
      status: UNIT_STATUS.ENABLED,
      createdAt: new Date('2026-12-05T10:20:30'),
      version: 0,
    });
    assert.equal(entry.module, LOG_MODULES.PRODUCT);
    assert.equal(entry.action, LOG_ACTIONS.UNIT_CREATE);
    assert.equal(entry.userId, 1n);
    assert.equal(entry.username, 'tester');
    assert.equal(entry.targetId, 5n);
    assert.equal(entry.targetDesc, '单位 台');
    assert.deepEqual(entry.detail, {
      snapshot: { name: '台', status: UNIT_STATUS.ENABLED },
    });
  });

  it('update：detail = casAuditDetail 只记真变维度', () => {
    const before = { name: '台', status: UNIT_STATUS.ENABLED };
    const row = {
      id: 1n,
      name: '台式机',
      status: UNIT_STATUS.ENABLED,
      createdAt: new Date('2026-12-05T10:20:30'),
      version: 4,
    };
    const entry = unitUpdateLogEntry(operator, before, row, ['name']);
    assert.equal(entry.module, LOG_MODULES.PRODUCT);
    assert.equal(entry.action, LOG_ACTIONS.UNIT_UPDATE);
    assert.equal(entry.targetId, 1n);
    assert.equal(entry.targetDesc, '单位 台式机');
    assert.deepEqual(entry.detail, {
      changed: ['name'],
      before: { name: '台' },
      after: { name: '台式机' },
    });
  });

  it('unitAuditSnapshot 两键基线', () => {
    assert.deepEqual(unitAuditSnapshot({ name: 'x', status: 'enabled' }), {
      name: 'x',
      status: 'enabled',
    });
  });
});
