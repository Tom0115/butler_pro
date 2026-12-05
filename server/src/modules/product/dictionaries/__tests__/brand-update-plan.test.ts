import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BRAND_STATUS } from '@butler/api-contracts';
import type { BrandUpdateDto } from '@butler/api-contracts';
import { brandDerivedColumns, planBrandUpdate, type BrandUpdateBefore } from '../brand-update-plan.js';

const BEFORE: BrandUpdateBefore = { name: '公牛', status: BRAND_STATUS.ENABLED, remark: '原备注' };

function update(partial: Partial<BrandUpdateDto>): BrandUpdateDto {
  return { id: '1', version: 3, ...partial };
}

describe('planBrandUpdate（品牌编辑决策层）', () => {
  it('改名：changedFields 只含 name，patch 携带派生列', () => {
    const plan = planBrandUpdate(update({ name: '公牛新' }), BEFORE);
    assert.deepEqual(plan.changedFields, ['name']);
    assert.equal(plan.patch.name, '公牛新');
    assert.deepEqual(
      { nameNorm: plan.patch.nameNorm, searchText: plan.patch.searchText },
      brandDerivedColumns('公牛新'),
    );
  });

  it('同名提交不判变：patch 为空', () => {
    const plan = planBrandUpdate(update({ name: BEFORE.name }), BEFORE);
    assert.deepEqual(plan.changedFields, []);
    assert.deepEqual(plan.patch, {});
  });

  it('改状态：只写 status 一个键', () => {
    const plan = planBrandUpdate(update({ status: BRAND_STATUS.DISABLED }), BEFORE);
    assert.deepEqual(plan.changedFields, ['status']);
    assert.deepEqual(Object.keys(plan.patch), ['status']);
    assert.equal(plan.patch.status, BRAND_STATUS.DISABLED);
  });

  it('状态同值不判变', () => {
    const plan = planBrandUpdate(update({ status: BRAND_STATUS.ENABLED }), BEFORE);
    assert.deepEqual(plan.changedFields, []);
    assert.deepEqual(plan.patch, {});
  });

  it('remark 缺省 = 不改动', () => {
    const plan = planBrandUpdate(update({ status: BRAND_STATUS.ENABLED, remark: undefined }), BEFORE);
    assert.deepEqual(plan.changedFields, []);
    assert.deepEqual(plan.patch, {});
  });

  it('remark null = 清空', () => {
    const plan = planBrandUpdate(update({ remark: null }), BEFORE);
    assert.deepEqual(plan.changedFields, ['remark']);
    assert.deepEqual(plan.patch, { remark: null });
  });

  it('remark 新值覆盖', () => {
    const plan = planBrandUpdate(update({ remark: '新备注' }), BEFORE);
    assert.deepEqual(plan.changedFields, ['remark']);
    assert.deepEqual(plan.patch, { remark: '新备注' });
  });

  it('组合变更：changedFields 顺序 = 契约字段序，派生列只随 name', () => {
    const plan = planBrandUpdate(
      update({ remark: '新备注', status: BRAND_STATUS.DISABLED, name: '德力西' }),
      BEFORE,
    );
    assert.deepEqual(plan.changedFields, ['name', 'remark', 'status']);
    assert.equal(Object.keys(plan.patch).length, 5);
    assert.deepEqual(
      {
        name: plan.patch.name,
        nameNorm: plan.patch.nameNorm,
        searchText: plan.patch.searchText,
        status: plan.patch.status,
        remark: plan.patch.remark,
      },
      {
        name: '德力西',
        ...brandDerivedColumns('德力西'),
        status: BRAND_STATUS.DISABLED,
        remark: '新备注',
      },
    );
  });

  it('只改 remark 不触发派生列重建', () => {
    const plan = planBrandUpdate(update({ remark: '换备注' }), BEFORE);
    assert.equal('nameNorm' in plan.patch, false);
    assert.equal('searchText' in plan.patch, false);
  });

  it('全不变：空 patch 空 changedFields（casUpdate 走不写库分支的前提）', () => {
    const plan = planBrandUpdate(update({}), BEFORE);
    assert.deepEqual(plan.changedFields, []);
    assert.deepEqual(plan.patch, {});
  });
});
