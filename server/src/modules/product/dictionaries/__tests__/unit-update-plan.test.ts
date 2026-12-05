import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { UNIT_STATUS, normalizeForDup } from '@butler/api-contracts';
import type { UnitUpdateDto } from '@butler/api-contracts';
import { planUnitUpdate, type UnitUpdateBefore } from '../unit-update-plan.js';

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
