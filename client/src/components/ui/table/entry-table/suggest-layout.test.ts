import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SUGGEST_COLUMN_DEFAULT_WIDTH,
  SUGGEST_COLUMN_MIN_WIDTH,
  SUGGEST_LIST_DEFAULT_WIDTH,
  SUGGEST_LIST_EMPTY_H,
  SUGGEST_LIST_FOOTER_H,
  SUGGEST_LIST_MAX_VISIBLE_ROWS,
  SUGGEST_LIST_MAX_WIDTH,
  SUGGEST_LIST_MIN_WIDTH,
  SUGGEST_LIST_ROW_H,
  SUGGEST_LIST_SKELETON_ROWS,
  SUGGEST_TABLE_CELL_PAD_X,
  SUGGEST_TABLE_EMPTY_H,
  SUGGEST_TABLE_FOOTER_H,
  SUGGEST_TABLE_MAX_VISIBLE_ROWS,
  SUGGEST_TABLE_MAX_WIDTH,
  SUGGEST_TABLE_MIN_WIDTH,
  SUGGEST_TABLE_ROW_H,
  SUGGEST_TABLE_SKELETON_ROWS,
  SUGGEST_TABLE_STACK_ROW_H,
  SUGGEST_TABLE_TH_H,
  preferredColumnWidth,
  resolveColumnMinWidth,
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

test('resolveColumnMinWidth 缺省回退 60、取整与下限钳制', () => {
  assert.equal(resolveColumnMinWidth(undefined), SUGGEST_COLUMN_MIN_WIDTH);
  assert.equal(resolveColumnMinWidth(0), SUGGEST_COLUMN_MIN_WIDTH);
  assert.equal(resolveColumnMinWidth(-10), SUGGEST_COLUMN_MIN_WIDTH);
  assert.equal(resolveColumnMinWidth(Number.NaN), SUGGEST_COLUMN_MIN_WIDTH);
  assert.equal(resolveColumnMinWidth(40), SUGGEST_COLUMN_MIN_WIDTH);
  assert.equal(resolveColumnMinWidth(96), 96);
  assert.equal(resolveColumnMinWidth(96.4), 96);
});

test('表格型候选宽度按声明宽总和加边框，受 520~840 钳制', () => {
  const layout = resolveSuggestLayout(baseTableInput());
  assert.equal(layout.variant, 'table');
  assert.equal(layout.width, SUGGEST_TABLE_MIN_WIDTH);
  assert.equal(layout.headerHeight, SUGGEST_TABLE_TH_H);
  assert.equal(layout.rowHeight, SUGGEST_TABLE_ROW_H);
  assert.equal(layout.cellPaddingX, SUGGEST_TABLE_CELL_PAD_X);
  assert.equal(
    resolveSuggestLayout(baseTableInput({ columns: [{ width: 200 }, { width: 200 }, { width: 200 }, { width: 120 }] })).width,
    722,
  );
  assert.equal(
    resolveSuggestLayout(baseTableInput({ columns: [{ width: 300 }, { width: 300 }, { width: 300 }] })).width,
    SUGGEST_TABLE_MAX_WIDTH,
  );
  assert.equal(
    resolveSuggestLayout(
      baseTableInput({
        columns: [
          { width: 180 },
          { width: 180 },
          { width: 72 },
          { width: 96 },
          { width: 96 },
          { width: 176 },
        ],
      }),
    ).width,
    802,
  );
});

test('表格型候选 configWidth、上限与视口钳制', () => {
  assert.equal(resolveSuggestLayout(baseTableInput({ configWidth: 500 })).width, SUGGEST_TABLE_MIN_WIDTH);
  assert.equal(resolveSuggestLayout(baseTableInput({ configWidth: 600 })).width, 600);
  assert.equal(
    resolveSuggestLayout(baseTableInput({ configWidth: 900, viewportWidth: 1280 })).width,
    SUGGEST_TABLE_MAX_WIDTH,
  );
  assert.equal(resolveSuggestLayout(baseTableInput({ viewportWidth: 375 })).width, 375 - 16);
  assert.equal(resolveSuggestLayout(baseTableInput({ viewportWidth: 200 })).width, 184);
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
});

test('表格高度契约：空态、加载、行数上限、堆叠行与截断提示', () => {
  const empty = resolveSuggestLayout(baseTableInput({ itemCount: 0 }));
  assert.equal(empty.contentKind, 'empty');
  assert.equal(empty.skeletonRows, SUGGEST_TABLE_SKELETON_ROWS);
  assert.equal(empty.emptyHeight, SUGGEST_TABLE_EMPTY_H);
  assert.equal(empty.footerHeight, 0);
  assert.equal(empty.nominalPanelHeight, 2 + SUGGEST_TABLE_TH_H + SUGGEST_TABLE_EMPTY_H);

  const loading = resolveSuggestLayout(
    baseTableInput({ itemCount: 0, loading: true }),
  );
  assert.equal(loading.contentKind, 'loading');
  assert.equal(loading.visibleRows, SUGGEST_TABLE_SKELETON_ROWS);
  assert.equal(
    loading.nominalPanelHeight,
    2 + SUGGEST_TABLE_TH_H + SUGGEST_TABLE_SKELETON_ROWS * SUGGEST_TABLE_ROW_H,
  );

  const many = resolveSuggestLayout(baseTableInput({ itemCount: 40 }));
  assert.equal(many.contentKind, 'items');
  assert.equal(many.visibleRows, SUGGEST_TABLE_MAX_VISIBLE_ROWS);
  assert.equal(
    many.nominalPanelHeight,
    2 + SUGGEST_TABLE_TH_H + SUGGEST_TABLE_MAX_VISIBLE_ROWS * SUGGEST_TABLE_ROW_H,
  );
  assert.equal(many.footerVisible, false);

  const truncated = resolveSuggestLayout(
    baseTableInput({ itemCount: 100, truncated: true }),
  );
  assert.equal(truncated.footerVisible, true);
  assert.equal(truncated.footerHeight, SUGGEST_TABLE_FOOTER_H);
  assert.equal(
    truncated.nominalPanelHeight,
    2 +
      SUGGEST_TABLE_TH_H +
      SUGGEST_TABLE_MAX_VISIBLE_ROWS * SUGGEST_TABLE_ROW_H +
      SUGGEST_TABLE_FOOTER_H,
  );

  const stacked = resolveSuggestLayout(baseTableInput({ stacked: true, itemCount: 3 }));
  assert.equal(stacked.rowHeight, SUGGEST_TABLE_STACK_ROW_H);
  assert.equal(
    stacked.nominalPanelHeight,
    2 + SUGGEST_TABLE_TH_H + 3 * SUGGEST_TABLE_STACK_ROW_H,
  );

  const truncatedEmpty = resolveSuggestLayout(
    baseTableInput({ itemCount: 0, truncated: true }),
  );
  assert.equal(truncatedEmpty.footerVisible, false);
  assert.equal(truncatedEmpty.footerHeight, 0);
});

test('列表高度契约保持旧尺寸不变', () => {
  const base = {
    columns: [],
    anchorWidth: 200,
    viewportWidth: 1280,
    loading: false,
    truncated: false,
  };
  const list = resolveSuggestLayout({ ...base, itemCount: 2 });
  assert.equal(list.variant, 'list');
  assert.equal(list.headerHeight, 0);
  assert.equal(list.rowHeight, SUGGEST_LIST_ROW_H);
  assert.equal(list.skeletonRows, SUGGEST_LIST_SKELETON_ROWS);
  assert.equal(list.emptyHeight, SUGGEST_LIST_EMPTY_H);
  assert.equal(list.cellPaddingX, 12);
  assert.equal(list.bodyPaddingY, 8);
  assert.equal(list.visibleRows, Math.min(2, SUGGEST_LIST_MAX_VISIBLE_ROWS));
  assert.equal(list.scrollContentHeight, 8 + 2 * SUGGEST_LIST_ROW_H);
  assert.equal(list.nominalPanelHeight, 2 + 8 + 2 * SUGGEST_LIST_ROW_H);

  const listMany = resolveSuggestLayout({ ...base, itemCount: 40 });
  assert.equal(listMany.visibleRows, SUGGEST_LIST_MAX_VISIBLE_ROWS);

  const listEmpty = resolveSuggestLayout({ ...base, itemCount: 0 });
  assert.equal(listEmpty.emptyHeight, SUGGEST_LIST_EMPTY_H);
  assert.equal(listEmpty.nominalPanelHeight, 2 + SUGGEST_LIST_EMPTY_H + 8);

  const listLoading = resolveSuggestLayout({ ...base, itemCount: 0, loading: true });
  assert.equal(listLoading.visibleRows, SUGGEST_LIST_SKELETON_ROWS);
  assert.equal(
    listLoading.nominalPanelHeight,
    2 + 8 + SUGGEST_LIST_SKELETON_ROWS * SUGGEST_LIST_ROW_H,
  );

  const listTruncated = resolveSuggestLayout({ ...base, itemCount: 100, truncated: true });
  assert.equal(listTruncated.footerHeight, SUGGEST_LIST_FOOTER_H);
  assert.equal(
    listTruncated.nominalPanelHeight,
    2 + 8 + SUGGEST_LIST_MAX_VISIBLE_ROWS * SUGGEST_LIST_ROW_H + SUGGEST_LIST_FOOTER_H,
  );
});

test('resolveSuggestHeight 按可用高度裁切且保持 footer/边框扣减', () => {
  const layout = resolveSuggestLayout(
    baseTableInput({ itemCount: 20, truncated: true }),
  );
  const full = resolveSuggestHeight(layout, 1000);
  assert.equal(full.panelMaxHeight, layout.nominalPanelHeight);
  assert.equal(full.contentMaxHeight, layout.scrollContentHeight);
  assert.equal(full.bodyHeight, layout.scrollContentHeight);

  const short = resolveSuggestHeight(layout, 160);
  assert.equal(short.panelMaxHeight, 160);
  assert.equal(short.contentMaxHeight, 160 - 2 - SUGGEST_TABLE_FOOTER_H);
  assert.equal(short.bodyHeight, SUGGEST_TABLE_TH_H + SUGGEST_TABLE_ROW_H);

  const exact = resolveSuggestHeight(
    layout,
    2 + SUGGEST_TABLE_TH_H + 3 * SUGGEST_TABLE_ROW_H + SUGGEST_TABLE_FOOTER_H,
  );
  assert.equal(exact.contentMaxHeight, SUGGEST_TABLE_TH_H + 3 * SUGGEST_TABLE_ROW_H);
  assert.equal(exact.bodyHeight, exact.contentMaxHeight);

  const tiny = resolveSuggestHeight(layout, 20);
  assert.equal(tiny.panelMaxHeight, 20);
  assert.equal(tiny.contentMaxHeight, 0);
  assert.equal(tiny.bodyHeight, 0);
});

test('resolveSuggestHeight 表格 items 高度按整数行量化且不超可用高度', () => {
  const layout = resolveSuggestLayout(baseTableInput({ itemCount: 7 }));
  assert.equal(layout.scrollContentHeight, SUGGEST_TABLE_TH_H + 7 * SUGGEST_TABLE_ROW_H);
  const full = resolveSuggestHeight(layout, 1000);
  assert.equal(full.bodyHeight, layout.scrollContentHeight);

  const clipped = resolveSuggestHeight(layout, 330);
  assert.equal(clipped.contentMaxHeight, 330 - 2);
  assert.equal(
    clipped.bodyHeight,
    SUGGEST_TABLE_TH_H + 6 * SUGGEST_TABLE_ROW_H,
  );
  assert.equal(clipped.bodyHeight < clipped.contentMaxHeight, true);
  assert.equal(
    (clipped.bodyHeight - SUGGEST_TABLE_TH_H) % SUGGEST_TABLE_ROW_H,
    0,
  );
});

test('resolveSuggestHeight 表格 loading 量化、empty 与列表保持原行为', () => {
  const loading = resolveSuggestLayout(baseTableInput({ itemCount: 0, loading: true }));
  const loaded = resolveSuggestHeight(loading, 150);
  assert.equal(loaded.contentMaxHeight, 150 - 2);
  assert.equal(
    loaded.bodyHeight,
    SUGGEST_TABLE_TH_H + 2 * SUGGEST_TABLE_ROW_H,
  );

  const empty = resolveSuggestLayout(baseTableInput({ itemCount: 0 }));
  const emptyFit = resolveSuggestHeight(empty, 1000);
  assert.equal(emptyFit.bodyHeight, empty.scrollContentHeight);
  const emptyShort = resolveSuggestHeight(empty, 150);
  assert.equal(emptyShort.bodyHeight, 150 - 2);

  const list = resolveSuggestLayout({
    columns: [],
    anchorWidth: 200,
    viewportWidth: 1280,
    itemCount: 20,
    loading: false,
    truncated: false,
  });
  const listFit = resolveSuggestHeight(list, 1000);
  assert.equal(listFit.bodyHeight, list.scrollContentHeight);
  const listShort = resolveSuggestHeight(list, 100);
  assert.equal(listShort.bodyHeight, 100 - 2);
});
