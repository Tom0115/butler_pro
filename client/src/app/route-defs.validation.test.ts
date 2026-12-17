import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ROUTE_DEFS } from './route-defs';
import {
  assertRouteDefs,
  validateRouteDefs,
  type RouteDefProblemCode,
  type RouteDefTable,
} from './route-defs.validation';

const codes = (routeDefs: RouteDefTable): RouteDefProblemCode[] =>
  validateRouteDefs(routeDefs).map((problem) => problem.code);

describe('route-defs', () => {
  it('断言通过（标题非空 / 路径非空且不重复）', () => {
    assert.doesNotThrow(() => assertRouteDefs());
    assert.deepEqual(codes(ROUTE_DEFS), []);
  });

  it('空标题 / 空路径 / 重复路径命中对应 code', () => {
    const routeDefs = {
      Home: { path: '/dup', title: '' },
      Other: { path: '/dup', title: '其他' },
      Blank: { path: '', title: '空白' },
    };
    const result = codes(routeDefs);
    assert.ok(result.includes('empty-route-title'));
    assert.ok(result.includes('duplicate-route-path'));
    assert.ok(result.includes('empty-route-path'));
  });

  it('断言失败时抛错并列出问题', () => {
    const routeDefs = { Home: { path: '/dup', title: '' } };
    assert.throws(() => assertRouteDefs(routeDefs), /empty-route-title/);
  });
});
