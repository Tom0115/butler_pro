import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BRAND_STATUS, BRAND_UPDATE_FIELDS } from '@butler/api-contracts';
import { buildBrandPatch, type BrandBaseline } from './brand-patch';

const baseline: BrandBaseline = { name: '正泰电工', remark: null, status: BRAND_STATUS.ENABLED };

describe('buildBrandPatch', () => {
  it('三个字段都没动时 changed=false（不发写请求、不涨版本）', () => {
    const result = buildBrandPatch(baseline, { name: '正泰电工', remark: '', status: BRAND_STATUS.ENABLED });
    assert.equal(result.changed, false);
    assert.deepEqual(result.patch, {});
  });

  it('只改名时只带 name', () => {
    const result = buildBrandPatch(baseline, { name: '正泰电器', remark: '', status: BRAND_STATUS.ENABLED });
    assert.deepEqual(result.patch, { name: '正泰电器' });
    assert.equal(result.changed, true);
  });

  it('只改状态时只带 status（行内启停与保存同一条通道）', () => {
    const result = buildBrandPatch(baseline, { name: '正泰电工', remark: '', status: BRAND_STATUS.DISABLED });
    assert.deepEqual(result.patch, { status: BRAND_STATUS.DISABLED });
  });

  it('备注空串与纯空格串都归一成清空（null）；原本就是 null 时不算改动', () => {
    const withRemark: BrandBaseline = { ...baseline, remark: '老备注' };
    assert.deepEqual(
      buildBrandPatch(withRemark, { name: '正泰电工', remark: '', status: BRAND_STATUS.ENABLED }).patch,
      { remark: null },
    );
    assert.deepEqual(
      buildBrandPatch(withRemark, { name: '正泰电工', remark: '   ', status: BRAND_STATUS.ENABLED }).patch,
      { remark: null },
    );
    assert.equal(
      buildBrandPatch(baseline, { name: '正泰电工', remark: '', status: BRAND_STATUS.ENABLED }).changed,
      false,
    );
  });

  it('改名按 trim 后比较，纯空格不算改名', () => {
    assert.equal(
      buildBrandPatch(baseline, { name: '  正泰电工  ', remark: '', status: BRAND_STATUS.ENABLED }).changed,
      false,
    );
    assert.deepEqual(
      buildBrandPatch(baseline, { name: '  正泰电器 ', remark: '', status: BRAND_STATUS.ENABLED }).patch,
      { name: '正泰电器' },
    );
  });

  it('多字段同时改时都带上', () => {
    const result = buildBrandPatch(baseline, { name: '正泰电器', remark: '新备注', status: BRAND_STATUS.DISABLED });
    assert.deepEqual(result.patch, { name: '正泰电器', remark: '新备注', status: BRAND_STATUS.DISABLED });
  });

  it('BRAND_UPDATE_FIELDS 钉死为三个可编辑字段（契约漂移即红）', () => {
    assert.deepEqual([...BRAND_UPDATE_FIELDS].sort(), ['name', 'remark', 'status']);
  });
});
