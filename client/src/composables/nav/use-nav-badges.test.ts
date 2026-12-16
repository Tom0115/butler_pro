import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { useNavBadges } from './use-nav-badges';

describe('useNavBadges', () => {
  it('当前无运行时数据源时返回空映射（不造假计数）', () => {
    const { badgeCounts } = useNavBadges();
    assert.deepEqual(badgeCounts.value, {});
  });
});
