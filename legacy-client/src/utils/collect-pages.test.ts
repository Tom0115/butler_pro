import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { collectAllPages } from './collect-pages.js';

/**
 * 「当前筛选全量」分页拉取（列表导出共用）的行为锚。
 *
 * 这段逻辑原先在五个列表页各写一遍（销售/退货/收款/商品/对账），且已经漂移
 * （退货页用 `[first.list].flat()`，其余用展开）。收口成纯函数后在此钉死三条
 * 用户可感知的契约：
 * ① 空态/超限**不发续页请求**（否则「命中 6 万单」会把超限提示推迟到几十秒后）；
 * ② 续页次数 = ceil(total / pageSize)，不多打一次空请求；
 * ③ 行序 = 服务端分页序拼接，不重排不去重。
 */
describe('collectAllPages', () => {
  function pager(total: number, pageSize: number) {
    const calls: number[] = [];
    const fetchPage = async (page: number) => {
      calls.push(page);
      const start = (page - 1) * pageSize;
      const rows = Array.from(
        { length: Math.max(0, Math.min(pageSize, total - start)) },
        (_, i) => start + i,
      );
      return { rows, total, raw: { page } };
    };
    return { fetchPage, calls };
  }

  it('空态：只打第 1 页，不返回行', async () => {
    const { fetchPage, calls } = pager(0, 100);
    const out = await collectAllPages(fetchPage, 100);
    assert.equal(out.status, 'empty');
    assert.equal(out.rows.length, 0);
    assert.deepEqual(calls, [1]);
  });

  it('超限：只打第 1 页，且带出真实 total 供提示用', async () => {
    const { fetchPage, calls } = pager(5001, 100);
    const out = await collectAllPages(fetchPage, 100);
    assert.equal(out.status, 'over-limit');
    assert.equal(out.total, 5001);
    assert.equal(out.rows.length, 0);
    assert.deepEqual(calls, [1]);
  });

  it('恰好等于上限：正常拉全量（边界不属于超限）', async () => {
    const { fetchPage } = pager(5000, 100);
    const out = await collectAllPages(fetchPage, 100);
    assert.equal(out.status, 'ok');
    assert.equal(out.rows.length, 5000);
  });

  it('整页整除：不多打一次空请求', async () => {
    const { fetchPage, calls } = pager(300, 100);
    const out = await collectAllPages(fetchPage, 100);
    assert.equal(out.rows.length, 300);
    assert.deepEqual(calls, [1, 2, 3]);
  });

  it('末页不足：页数与行序都对', async () => {
    const { fetchPage, calls } = pager(250, 100);
    const out = await collectAllPages(fetchPage, 100);
    assert.deepEqual(calls, [1, 2, 3]);
    assert.equal(out.rows.length, 250);
    assert.deepEqual(out.rows.slice(0, 3), [0, 1, 2]);
    assert.deepEqual(out.rows.slice(-3), [247, 248, 249]);
  });

  it('单页：只打一次', async () => {
    const { fetchPage, calls } = pager(7, 100);
    const out = await collectAllPages(fetchPage, 100);
    assert.deepEqual(calls, [1]);
    assert.equal(out.rows.length, 7);
  });

  it('首屏原文透传（对账单要用期初/期末拼表尾）', async () => {
    const { fetchPage } = pager(5, 100);
    const out = await collectAllPages(fetchPage, 100);
    assert.deepEqual(out.first, { page: 1 });
  });
});
