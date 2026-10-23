import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprintOf, type CapturedError } from './error-aggregator.js';

/**
 * 错误指纹（2026-10-22 补可观测性）。
 *
 * 指纹决定"同一个 bug 是否被归并成一条"。算错的两种后果都严重：
 * - **太细**（含行号/变量）：同一 bug 随代码改动或不同入参裂成多条，
 *   运维看到 50 条"不同错误"，实际是 1 个问题 → 聚合失去意义。
 * - **太粗**（只按 name）：完全不同的 bug 被合并，第一条的栈掩盖了其余的。
 * 这里锁住"该合并的合并、该分开的分开"。
 */

const base: CapturedError = {
  name: 'TypeError',
  message: 'x is not a function',
  route: '/api/sale/create',
  stack: [
    'TypeError: x is not a function',
    '    at createSale (/app/server/dist/modules/sale/sale.service.js:120:15)',
    '    at processTicksAndRejections (node:internal/process/task_queues:95:5)',
  ].join('\n'),
};

describe('fingerprintOf 错误指纹', () => {
  it('同一错误（栈帧相同、仅行号不同）归并为同一指纹', () => {
    const a = fingerprintOf(base);
    const b = fingerprintOf({
      ...base,
      stack: [
        'TypeError: x is not a function',
        '    at createSale (/app/server/dist/modules/sale/sale.service.js:999:42)', // 行号/列号都变了
        '    at processTicksAndRejections (node:internal/process/task_queues:95:5)',
      ].join('\n'),
    });
    assert.equal(a, b, '行号漂移不该产生新指纹（否则每次改代码都裂一条）');
  });

  it('message 不同但栈帧相同 → 仍归并（同一处代码抛同类错）', () => {
    const a = fingerprintOf(base);
    const b = fingerprintOf({ ...base, message: 'y is not a function' });
    assert.equal(a, b);
  });

  it('不同抛错位置 → 分开（不能把两个 bug 合成一条）', () => {
    const a = fingerprintOf(base);
    const b = fingerprintOf({
      ...base,
      stack: [
        'TypeError: x is not a function',
        '    at refundSale (/app/server/dist/modules/sale/sale-return.service.js:88:9)',
      ].join('\n'),
    });
    assert.notEqual(a, b);
  });

  it('不同路由 → 分开（同一函数在销售与退货下单都抛，但定位路径不同）', () => {
    const a = fingerprintOf(base);
    const b = fingerprintOf({ ...base, route: '/api/sale/return/create' });
    assert.notEqual(a, b);
  });

  it('错误类型不同 → 分开（TypeError vs MoneyError 是两类问题）', () => {
    const a = fingerprintOf(base);
    const b = fingerprintOf({ ...base, name: 'MoneyError' });
    assert.notEqual(a, b);
  });

  it('忽略 node_modules 与 node:internal 栈帧（选业务首帧）', () => {
    const withLib = fingerprintOf({
      ...base,
      stack: [
        'Error: boom',
        '    at someLib (/app/node_modules/decimal.js/decimal.js:100:5)',
        '    at nodeInternal (node:internal/process/task_queues:95:5)',
        '    at createSale (/app/server/dist/modules/sale/sale.service.js:120:15)',
      ].join('\n'),
    });
    assert.equal(withLib, fingerprintOf(base), '应跳过库帧，落到同一个业务帧');
  });

  it('无栈时稳定可算（返回确定值，不抛）', () => {
    const a = fingerprintOf({ name: 'Error', message: 'no stack', route: '/x' });
    const b = fingerprintOf({ name: 'Error', message: 'no stack', route: '/x' });
    assert.equal(a, b);
    assert.equal(a.length, 16);
  });

  it('指纹是 16 位十六进制（够短可读，碰撞可忽略）', () => {
    assert.match(fingerprintOf(base), /^[0-9a-f]{16}$/);
  });
});
