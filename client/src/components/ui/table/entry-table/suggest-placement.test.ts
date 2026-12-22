import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveSuggestPlacement } from './suggest-placement';

const base = {
  anchorTop: 400,
  anchorBottom: 436,
  viewportHeight: 800,
  preferredHeight: 300,
  offset: 6,
  padding: 8,
};

test('下方达到偏好高度时优先放在下方，即使上方空间更大', () => {
  const decision = resolveSuggestPlacement({
    ...base,
    anchorTop: 350,
    anchorBottom: 386,
    preferredHeight: 200,
  });
  assert.equal(decision.side, 'bottom');
  assert.equal(decision.placement, 'bottom-start');
  assert.equal(decision.space, 400);
});

test('下方不足而上方满足偏好高度时放在上方', () => {
  const decision = resolveSuggestPlacement({
    ...base,
    anchorTop: 600,
    anchorBottom: 636,
    preferredHeight: 420,
  });
  assert.equal(decision.side, 'top');
  assert.equal(decision.placement, 'top-start');
  assert.equal(decision.space, 586);
});

test('两边都达不到偏好高度时选空间更大的一侧，相等回退下方', () => {
  const top = resolveSuggestPlacement({
    ...base,
    preferredHeight: 500,
  });
  assert.equal(top.side, 'top');
  assert.equal(top.space, 386);

  const equal = resolveSuggestPlacement({
    ...base,
    anchorTop: 382,
    anchorBottom: 418,
    preferredHeight: 500,
  });
  assert.equal(equal.side, 'bottom');
  assert.equal(equal.space, 368);
});

test('临界值刚好等于偏好高度时算放得下', () => {
  const bottom = resolveSuggestPlacement({
    ...base,
    preferredHeight: 350,
  });
  assert.equal(bottom.side, 'bottom');
  assert.equal(bottom.space, 350);

  const top = resolveSuggestPlacement({
    ...base,
    preferredHeight: 386,
    anchorTop: 400,
    anchorBottom: 500,
    viewportHeight: 800,
  });
  assert.equal(top.side, 'top');
  assert.equal(top.space, 386);
});

test('不受历史侧或内容高度影响且同输入幂等', () => {
  const input = { ...base, preferredHeight: 420 };
  const first = resolveSuggestPlacement(input);
  const second = resolveSuggestPlacement(input);
  const third = resolveSuggestPlacement({ ...input });
  assert.deepEqual(first, second);
  assert.deepEqual(second, third);
  assert.equal(first.side, first.side);
});

test('可用空间下限为 0', () => {
  const decision = resolveSuggestPlacement({
    ...base,
    anchorTop: 0,
    anchorBottom: 800,
    preferredHeight: 500,
  });
  assert.equal(decision.side, 'bottom');
  assert.equal(decision.space, 0);
});
