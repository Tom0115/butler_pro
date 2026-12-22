import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveSuggestPlacement } from './suggest-placement';

const base = {
  anchorTop: 400,
  anchorBottom: 436,
  viewportHeight: 800,
  naturalHeight: 300,
  offset: 6,
  padding: 8,
  currentSide: null,
  minUsableHeight: 100,
  hysteresis: 44,
};

test('上下都放得下时默认在下方，已有上侧则保持上侧', () => {
  const bottom = resolveSuggestPlacement(base);
  assert.equal(bottom.side, 'bottom');
  assert.equal(bottom.placement, 'bottom-start');
  assert.equal(bottom.space, 350);

  const top = resolveSuggestPlacement({ ...base, currentSide: 'top' });
  assert.equal(top.side, 'top');
  assert.equal(top.placement, 'top-start');
  assert.equal(top.space, 386);
});

test('只有下方放得下时在下方，只有上方放得下时翻到上方', () => {
  const bottomOnly = resolveSuggestPlacement({
    ...base,
    anchorTop: 300,
    anchorBottom: 336,
    viewportHeight: 900,
    naturalHeight: 500,
  });
  assert.equal(bottomOnly.side, 'bottom');
  assert.equal(bottomOnly.placement, 'bottom-start');
  assert.equal(bottomOnly.space, 550);

  const topOnly = resolveSuggestPlacement({
    ...base,
    anchorTop: 600,
    anchorBottom: 636,
    naturalHeight: 420,
  });
  assert.equal(topOnly.side, 'top');
  assert.equal(topOnly.placement, 'top-start');
  assert.equal(topOnly.space, 586);
});

test('两边都放不下时选空间更大的一侧，相等默认下方', () => {
  const top = resolveSuggestPlacement({ ...base, naturalHeight: 500 });
  assert.equal(top.side, 'top');
  assert.equal(top.space, 386);

  const equal = resolveSuggestPlacement({
    ...base,
    anchorTop: 382,
    anchorBottom: 418,
    viewportHeight: 800,
    naturalHeight: 500,
  });
  assert.equal(equal.side, 'bottom');
  assert.equal(equal.space, 368);
});

test('两边都放不下时按整行滞回避免临界反复翻面', () => {
  const keep = resolveSuggestPlacement({
    ...base,
    anchorTop: 374,
    anchorBottom: 456,
    naturalHeight: 500,
    currentSide: 'bottom',
    hysteresis: 44,
  });
  assert.equal(keep.side, 'bottom');
  assert.equal(keep.space, 330);

  const flip = resolveSuggestPlacement({
    ...base,
    anchorTop: 388,
    anchorBottom: 470,
    naturalHeight: 500,
    currentSide: 'bottom',
    hysteresis: 44,
  });
  assert.equal(flip.side, 'top');
  assert.equal(flip.space, 374);
});

test('当前侧连最小可用高度都不够且另一侧更大时立即切换', () => {
  const decision = resolveSuggestPlacement({
    ...base,
    anchorTop: 44,
    anchorBottom: 766,
    naturalHeight: 500,
    currentSide: 'bottom',
    minUsableHeight: 122,
    hysteresis: 44,
  });
  assert.equal(decision.side, 'top');
  assert.equal(decision.space, 30);
});

test('可用空间下限为 0 且同输入幂等', () => {
  const input = {
    ...base,
    anchorTop: 0,
    anchorBottom: 800,
    naturalHeight: 500,
  };
  const first = resolveSuggestPlacement(input);
  const second = resolveSuggestPlacement(input);
  assert.equal(first.side, 'bottom');
  assert.equal(first.space, 0);
  assert.deepEqual(second, first);
});
