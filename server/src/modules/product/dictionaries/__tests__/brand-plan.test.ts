import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BRAND_STATUS, ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { BrandUpdateDto } from '@butler/api-contracts';
import type { ProductSearchPlan } from '../../../../common/search/engine.js';
import {
  BRAND_BATCH_DELETE_RACE_MESSAGE,
  BRAND_CAS,
  BRAND_DELETE_RACE_MESSAGE,
  BRAND_DUP_CREATE,
  BRAND_DUP_UPDATE,
  BRAND_IN_USE_MESSAGE,
  BRAND_IN_USE_REASON,
  BRAND_NOT_FOUND,
  brandAuditSnapshot,
  brandCreateLogEntry,
  brandDerivedColumns,
  brandUpdateLogEntry,
  nextBrandSearchPhase,
  planBrandUpdate,
  toBrandCreateData,
  toBrandDto,
  type BrandUpdateBefore,
} from '../brand-plan.js';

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

describe('品牌文案与 CAS 常量单源', () => {
  it('NOT_FOUND 即 CAS.notFound（detail 与 CAS 同码同文案，不再散写两份）', () => {
    assert.deepEqual(BRAND_CAS.notFound, BRAND_NOT_FOUND);
    assert.deepEqual(BRAND_NOT_FOUND, {
      code: ERR.DICTIONARY.BRAND_NOT_FOUND,
      message: '品牌不存在或已被删除',
    });
  });

  it('CAS.conflict 与两条撞名文案精确钉', () => {
    assert.deepEqual(BRAND_CAS.conflict, {
      code: ERR.DICTIONARY.BRAND_VERSION_CONFLICT,
      message: '该品牌已被他人修改，请刷新后重试',
    });
    assert.deepEqual(BRAND_DUP_CREATE, {
      code: ERR.DICTIONARY.BRAND_EXISTS,
      message: '品牌名称已存在；若属已停用的品牌，请在品牌管理中取消「隐藏停用品牌」后启用',
    });
    assert.deepEqual(BRAND_DUP_UPDATE, {
      code: ERR.DICTIONARY.BRAND_EXISTS,
      message: '品牌名称已存在（停用档同样占用名称）；请换一个名称，或到品牌管理核对同名档案',
    });
  });

  it('删除拦截文案精确钉（单删中性句 / 单删竞态 / 批删竞态 / 引用原因）', () => {
    assert.equal(BRAND_IN_USE_MESSAGE, '该品牌已被商品引用，无法删除');
    assert.equal(BRAND_DELETE_RACE_MESSAGE, '删除瞬间有商品挂上了该品牌，本次未删除，请刷新后重试');
    assert.equal(BRAND_BATCH_DELETE_RACE_MESSAGE, '删除瞬间有商品挂上了引用，本次未删除任何品牌，请刷新后重试');
    assert.equal(BRAND_IN_USE_REASON, '已被商品引用');
  });
});

describe('toBrandCreateData', () => {
  it('新建恒启用：派生列随 name，remark 缺省落 null', () => {
    assert.deepEqual(toBrandCreateData({ name: '公牛' }), {
      name: '公牛',
      ...brandDerivedColumns('公牛'),
      status: BRAND_STATUS.ENABLED,
      remark: null,
    });
  });

  it('remark 显式值透传', () => {
    assert.equal(toBrandCreateData({ name: '公牛', remark: '插座行业' }).remark, '插座行业');
  });
});

describe('toBrandDto', () => {
  it('wire 映射：id 转字符串、createdAt 格式化字符串、status 透传', () => {
    const dto = toBrandDto({
      id: 7n,
      name: '公牛',
      status: 'disabled',
      remark: null,
      createdAt: new Date('2026-12-05T10:20:30'),
      version: 2,
    });
    assert.equal(dto.id, '7');
    assert.equal(dto.name, '公牛');
    assert.equal(dto.status, 'disabled');
    assert.equal(dto.remark, null);
    assert.equal(dto.version, 2);
    assert.match(dto.createdAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });
});

describe('品牌审计三形', () => {
  const operator = { id: 1n, username: 'tester' };

  it('create：快照基线 detail，module/action/targetDesc 钉', () => {
    const entry = brandCreateLogEntry(operator, {
      id: 5n,
      name: '公牛',
      status: BRAND_STATUS.ENABLED,
      remark: null,
      createdAt: new Date('2026-12-05T10:20:30'),
      version: 0,
    });
    assert.equal(entry.module, LOG_MODULES.PRODUCT);
    assert.equal(entry.action, LOG_ACTIONS.BRAND_CREATE);
    assert.equal(entry.userId, 1n);
    assert.equal(entry.username, 'tester');
    assert.equal(entry.targetId, 5n);
    assert.equal(entry.targetDesc, '品牌 公牛');
    assert.deepEqual(entry.detail, {
      snapshot: { name: '公牛', status: BRAND_STATUS.ENABLED, remark: null },
    });
  });

  it('update：detail = casAuditDetail 只记真变维度', () => {
    const before = { name: '正泰', status: BRAND_STATUS.ENABLED, remark: null };
    const row = {
      id: 1n,
      name: '正泰电工',
      status: BRAND_STATUS.ENABLED,
      remark: '新备注',
      createdAt: new Date('2026-12-05T10:20:30'),
      version: 4,
    };
    const entry = brandUpdateLogEntry(operator, before, row, ['name', 'remark']);
    assert.equal(entry.module, LOG_MODULES.PRODUCT);
    assert.equal(entry.action, LOG_ACTIONS.BRAND_UPDATE);
    assert.equal(entry.targetId, 1n);
    assert.equal(entry.targetDesc, '品牌 正泰电工');
    assert.deepEqual(entry.detail, {
      changed: ['name', 'remark'],
      before: { name: '正泰', remark: null },
      after: { name: '正泰电工', remark: '新备注' },
    });
  });

  it('brandAuditSnapshot 三键基线', () => {
    assert.deepEqual(brandAuditSnapshot({ name: 'x', status: 'enabled', remark: null }), {
      name: 'x',
      status: 'enabled',
      remark: null,
    });
  });
});

describe('nextBrandSearchPhase（三阶段推进决策表）', () => {
  function planOf(parts: Partial<ProductSearchPlan>): ProductSearchPlan {
    return {
      q: '公牛',
      words: [],
      phrases: [],
      rankExtra: { phrase: '', compact: '', codePrefixPattern: '' },
      looseWords: null,
      ...parts,
    };
  }

  const phrasePlan = planOf({
    words: ['公牛'],
    phrases: [{ raw: '公牛', compact: '公牛' }],
  });
  const phraseNoWordPlan = planOf({
    words: [],
    phrases: [{ raw: '公牛', compact: '公牛' }],
  });
  const wordOnlyPlan = planOf({ words: ['gongniu'] });
  const loosePlan = planOf({
    words: ['AB-CD', '电机'],
    phrases: [
      { raw: 'AB-CD', compact: 'ABCD' },
      { raw: '电机', compact: '电机' },
    ],
    looseWords: ['ab', 'cd', '电机'],
  });
  const looseNoPhrasePlan = planOf({ words: ['AB-CD'], phrases: [], looseWords: ['ab', 'cd'] });

  it('phrases 空 → 首相 fallback（不跑 precise）', () => {
    assert.equal(nextBrandSearchPhase(wordOnlyPlan, []), 'fallback');
  });

  it('phrases 非空 → 首相 precise', () => {
    assert.equal(nextBrandSearchPhase(phrasePlan, []), 'precise');
  });

  it('precise 有命中 → 停（回 precise 结果）', () => {
    assert.equal(
      nextBrandSearchPhase(phrasePlan, [{ phase: 'precise', total: 3 }]),
      null,
    );
  });

  it('precise 空且 words 空 → 停在 precise（不发 fallback）', () => {
    assert.equal(
      nextBrandSearchPhase(phraseNoWordPlan, [{ phase: 'precise', total: 0 }]),
      null,
    );
  });

  it('precise 空且 words 非空 → 推进 fallback', () => {
    assert.equal(
      nextBrandSearchPhase(loosePlan, [{ phase: 'precise', total: 0 }]),
      'fallback',
    );
  });

  it('fallback 有命中 → 停（回 fallback 结果）', () => {
    assert.equal(
      nextBrandSearchPhase(loosePlan, [
        { phase: 'precise', total: 0 },
        { phase: 'fallback', total: 2 },
      ]),
      null,
    );
  });

  it('fallback 空且 looseWords 为 null → 停（不跑 fallback-split）', () => {
    assert.equal(
      nextBrandSearchPhase(wordOnlyPlan, [{ phase: 'fallback', total: 0 }]),
      null,
    );
  });

  it('fallback 空且 looseWords 非空 → 推进 fallback-split', () => {
    assert.equal(
      nextBrandSearchPhase(loosePlan, [
        { phase: 'precise', total: 0 },
        { phase: 'fallback', total: 0 },
      ]),
      'fallback-split',
    );
  });

  it('fallback-split 已执行 → 终止（决策表自闭环，循环不空转）', () => {
    assert.equal(
      nextBrandSearchPhase(loosePlan, [
        { phase: 'precise', total: 0 },
        { phase: 'fallback', total: 0 },
        { phase: 'fallback-split', total: 0 },
      ]),
      null,
    );
  });

  it('phrases 空直落 fallback 后同表推进：fallback 空且 looseWords 非空 → fallback-split', () => {
    assert.equal(
      nextBrandSearchPhase(looseNoPhrasePlan, [{ phase: 'fallback', total: 0 }]),
      'fallback-split',
    );
  });
});
