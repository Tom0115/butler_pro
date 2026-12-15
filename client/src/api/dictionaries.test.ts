import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  brandCreate,
  brandDelete,
  brandDetail,
  brandList,
  brandUpdate,
  resetBrandMock,
} from './dictionaries';
import { BRAND_STATUS } from '@butler/api-contracts';

describe('dictionaries mock（品牌域）', () => {
  beforeEach(() => {
    resetBrandMock();
  });

  it('list 分页切片与总数', async () => {
    const page1 = await brandList({ page: 1, pageSize: 3 });
    assert.equal(page1.list.length, 3);
    assert.equal(page1.total, 8);
    const page3 = await brandList({ page: 3, pageSize: 3 });
    assert.equal(page3.list.length, 2);
  });

  it('list keyword 与 status 过滤', async () => {
    const byKeyword = await brandList({ page: 1, pageSize: 20, keyword: '电工' });
    assert.deepEqual(byKeyword.list.map((row) => row.name), ['正泰电工']);
    const byStatus = await brandList({ page: 1, pageSize: 20, status: BRAND_STATUS.DISABLED });
    assert.deepEqual(byStatus.list.map((row) => row.name), ['飞利浦']);
  });

  it('detail 缺失抛业务错', async () => {
    await assert.rejects(brandDetail('999'), /品牌不存在/);
  });

  it('create 同名拒绝、成功落库且 id 为字符串', async () => {
    await assert.rejects(brandCreate({ name: '公牛' }), /品牌名称已存在/);
    const created = await brandCreate({ name: '  公牛新能源  ', remark: '新线' });
    assert.equal(created.name, '公牛新能源');
    assert.equal(typeof created.id, 'string');
    assert.equal(created.status, BRAND_STATUS.ENABLED);
    assert.match(created.createdAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it('update 差量字段只动提交的键且版本推进；陈旧版本拒绝', async () => {
    const before = await brandDetail('1');
    const updated = await brandUpdate({ id: before.id, version: before.version, remark: '新备注' });
    assert.equal(updated.remark, '新备注');
    assert.equal(updated.name, before.name);
    assert.equal(updated.version, before.version + 1);
    await assert.rejects(
      brandUpdate({ id: before.id, version: before.version, name: '改名' }),
      /数据已被他人修改/,
    );
  });

  it('update 改名撞唯一键拒绝且版本不动', async () => {
    const target = await brandDetail('1');
    await assert.rejects(brandUpdate({ id: target.id, version: target.version, name: '德力西' }), /品牌名称已存在/);
    const after = await brandDetail('1');
    assert.equal(after.version, target.version);
  });

  it('delete 版本对得上才删得掉', async () => {
    const target = await brandDetail('2');
    await assert.rejects(brandDelete({ id: target.id, version: target.version + 5 }), /数据已被他人修改/);
    await brandDelete({ id: target.id, version: target.version });
    await assert.rejects(brandDetail('2'), /品牌不存在/);
  });
});
