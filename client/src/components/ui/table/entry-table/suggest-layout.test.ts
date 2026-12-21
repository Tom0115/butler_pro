import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SUGGEST_COLUMN_DEFAULT_WIDTH,
  SUGGEST_COLUMN_MIN_WIDTH,
  SUGGEST_EMPTY_H,
  SUGGEST_FOOTER_H,
  SUGGEST_LIST_DEFAULT_WIDTH,
  SUGGEST_LIST_MAX_WIDTH,
  SUGGEST_LIST_MIN_WIDTH,
  SUGGEST_ROW_H,
  SUGGEST_STACK_ROW_H,
  SUGGEST_TABLE_DEFAULT_MIN_WIDTH,
  SUGGEST_TABLE_MAX_WIDTH,
  SUGGEST_TABLE_MIN_WIDTH,
  SUGGEST_TH_H,
  preferredColumnWidth,
  resolveSuggestHeight,
  resolveSuggestLayout,
} from './suggest-layout';

const columns = [
  { width: 140 },
  { width: 100 },
  { width: 60 },
  { width: 90 },
];

function baseTableInput(overrides: Record<string, unknown> = {}) {
  return {
    columns,
    anchorWidth: 220,
    viewportWidth: 1280,
    itemCount: 1,
    loading: false,
    truncated: false,
    stacked: false,
    ...overrides,
  };
}

test('preferredColumnWidth 解析数值、px 字符串与非法值', () => {
  assert.equal(preferredColumnWidth(140), 140);
  assert.equal(preferredColumnWidth(140.6), 141);
  assert.equal(preferredColumnWidth('120px'), 120);
  assert.equal(preferredColumnWidth(' 88.4px '), 88);
  assert.equal(preferredColumnWidth('50%'), SUGGEST_COLUMN_DEFAULT_WIDTH);
  assert.equal(preferredColumnWidth(0), SUGGEST_COLUMN_DEFAULT_WIDTH);
  assert.equal(preferredColumnWidth(undefined), SUGGEST_COLUMN_DEFAULT_WIDTH);
});

test('表格型候选默认宽度按列宽总和抬到 420 并精确分配列宽', () => {
  const layout = resolveSuggestLayout(baseTableInput());
  assert.equal(layout.variant, 'table');
  assert.equal(layout.width, SUGGEST_TABLE_DEFAULT_MIN_WIDTH);
  assert.equal(layout.horizontalScroll, false);
  assert.equal(
    layout.columnWidths.reduce((sum, width) => sum + width, 0),
    layout.width - 2,
  );
  assert.equal(layout.columnWidths.length, 4);
  assert.equal(
    layout.columnWidths.every((width) => Number.isInteger(width) && width >= SUGGEST_COLUMN_MIN_WIDTH),
    true,
  );
  assert.equal(layout.headerHeight, SUGGEST_TH_H);
  assert.equal(layout.rowHeight, SUGGEST_ROW_H);
});

test('表格型候选 configWidth、上限与视口钳制', () => {
  const config = resolveSuggestLayout(baseTableInput({ configWidth: 500 }));
  assert.equal(config.width, 500);
  assert.equal(
    config.columnWidths.reduce((sum, width) => sum + width, 0),
    498,
  );

  const huge = resolveSuggestLayout(baseTableInput({ configWidth: 900, viewportWidth: 1280 }));
  assert.equal(huge.width, SUGGEST_TABLE_MAX_WIDTH);

  const narrow = resolveSuggestLayout(baseTableInput({ viewportWidth: 375 }));
  assert.equal(narrow.width, 375 - 16);
  assert.equal(narrow.horizontalScroll, false);
  assert.equal(
    narrow.columnWidths.reduce((sum, width) => sum + width, 0),
    narrow.width - 2,
  );
  assert.equal(
    narrow.columnWidths.every((width) => width >= SUGGEST_COLUMN_MIN_WIDTH),
    true,
  );

  const tiny = resolveSuggestLayout(baseTableInput({ viewportWidth: 200 }));
  assert.equal(tiny.width, 184);
  assert.equal(tiny.horizontalScroll, true);
  assert.deepEqual(tiny.columnWidths, [56, 56, 56, 56]);
  assert.equal(
    resolveSuggestLayout(baseTableInput({ configWidth: 300, viewportWidth: 900 })).width,
    SUGGEST_TABLE_MIN_WIDTH,
  );
});

test('简单列表型候选宽度对齐锚点但钳制在 280~480', () => {
  const base = {
    anchorWidth: 0,
    viewportWidth: 1280,
    itemCount: 2,
    loading: false,
    truncated: false,
  };
  assert.equal(resolveSuggestLayout(base).variant, 'list');
  assert.equal(resolveSuggestLayout(base).width, SUGGEST_LIST_DEFAULT_WIDTH);
  assert.equal(
    resolveSuggestLayout({ ...base, anchorWidth: 500 }).width,
    SUGGEST_LIST_MAX_WIDTH,
  );
  assert.equal(
    resolveSuggestLayout({ ...base, configWidth: 300 }).width,
    300,
  );
  const narrow = resolveSuggestLayout({ ...base, anchorWidth: 500, viewportWidth: 300 });
  assert.equal(narrow.width, 300 - 16);
  assert.equal(narrow.width <= SUGGEST_LIST_MAX_WIDTH, true);
  assert.equal(narrow.width >= SUGGEST_LIST_MIN_WIDTH, true);
  assert.deepEqual(narrow.columnWidths, []);
});

test('高度契约：空态、加载、行数上限、堆叠行与截断提示', () => {
  const empty = resolveSuggestLayout(baseTableInput({ itemCount: 0 }));
  assert.equal(empty.contentKind, 'empty');
  assert.equal(empty.headerHeight + empty.bodyPaddingY + empty.emptyHeight, empty.scrollContentHeight);
  assert.equal(empty.nominalPanelHeight, 2 + SUGGEST_TH_H + SUGGEST_EMPTY_H);

  const loading = resolveSuggestLayout(
    baseTableInput({ itemCount: 0, loading: true }),
  );
  assert.equal(loading.contentKind, 'loading');
  assert.equal(loading.visibleRows, 3);
  assert.equal(loading.nominalPanelHeight, 2 + SUGGEST_TH_H + 3 * SUGGEST_ROW_H);

  const many = resolveSuggestLayout(baseTableInput({ itemCount: 40 }));
  assert.equal(many.contentKind, 'items');
  assert.equal(many.visibleRows, 8);
  assert.equal(many.nominalPanelHeight, 2 + SUGGEST_TH_H + 8 * SUGGEST_ROW_H);
  assert.equal(many.footerVisible, false);

  const truncated = resolveSuggestLayout(
    baseTableInput({ itemCount: 100, truncated: true }),
  );
  assert.equal(truncated.footerVisible, true);
  assert.equal(truncated.footerHeight, SUGGEST_FOOTER_H);
  assert.equal(
    truncated.nominalPanelHeight,
    2 + SUGGEST_TH_H + 8 * SUGGEST_ROW_H + SUGGEST_FOOTER_H,
  );

  const stacked = resolveSuggestLayout(baseTableInput({ stacked: true, itemCount: 3 }));
  assert.equal(stacked.rowHeight, SUGGEST_STACK_ROW_H);
  assert.equal(stacked.nominalPanelHeight, 2 + SUGGEST_TH_H + 3 * SUGGEST_STACK_ROW_H);

  const list = resolveSuggestLayout({
    columns: [],
    anchorWidth: 200,
    viewportWidth: 1280,
    itemCount: 2,
    loading: false,
    truncated: false,
  });
  assert.equal(list.variant, 'list');
  assert.equal(list.scrollContentHeight, 8 + 2 * SUGGEST_ROW_H);
  assert.equal(list.nominalPanelHeight, 2 + 8 + 2 * SUGGEST_ROW_H);

  const truncatedEmpty = resolveSuggestLayout(
    baseTableInput({ itemCount: 0, truncated: true }),
  );
  assert.equal(truncatedEmpty.footerVisible, false);
});

test('resolveSuggestHeight 按可用高度裁切且保持 footer/边框扣减', () => {
  const layout = resolveSuggestLayout(
    baseTableInput({ itemCount: 20, truncated: true }),
  );
  const full = resolveSuggestHeight(layout, 1000);
  assert.equal(full.panelMaxHeight, layout.nominalPanelHeight);
  assert.equal(full.contentMaxHeight, layout.scrollContentHeight);

  const short = resolveSuggestHeight(layout, 160);
  assert.equal(short.panelMaxHeight, 160);
  assert.equal(short.contentMaxHeight, 160 - 2 - SUGGEST_FOOTER_H);

  const tiny = resolveSuggestHeight(layout, 20);
  assert.equal(tiny.panelMaxHeight, 20);
  assert.equal(tiny.contentMaxHeight, 0);
});
