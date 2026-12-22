import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SELECTION_COLUMN_WIDTH } from '../data-table/columns';
import { normalizeSuggestConfig, resolveSuggestStripLane, suggestConfig } from './suggest-config';
import {
  preferredColumnWidth,
  resolveColumnMinWidth,
  resolveSuggestHeight,
  resolveSuggestLayout,
} from './suggest-layout';

const PANEL = suggestConfig.panel;
const TABLE = suggestConfig.table;
const LIST = suggestConfig.list;
const STRIP_LANE = resolveSuggestStripLane(TABLE);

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

function expectedTableWidth(
  columnsWidthSum: number,
  configWidth?: number,
  viewportWidth = 1280,
  selectionWidth = 0,
) {
  const cap = Math.min(TABLE.maxWidth, viewportWidth - PANEL.margin * 2);
  const minOuter = Math.min(TABLE.minWidth, cap);
  const desired =
    configWidth !== undefined
      ? configWidth
      : columnsWidthSum + selectionWidth + PANEL.border + STRIP_LANE;
  return Math.max(minOuter, Math.min(cap, desired));
}

test('preferredColumnWidth 解析数值、px 字符串与非法值', () => {
  assert.equal(preferredColumnWidth(140), 140);
  assert.equal(preferredColumnWidth(140.6), 141);
  assert.equal(preferredColumnWidth('120px'), 120);
  assert.equal(preferredColumnWidth(' 88.4px '), 88);
  assert.equal(preferredColumnWidth('50%'), TABLE.columnDefaultWidth);
  assert.equal(preferredColumnWidth(0), TABLE.columnDefaultWidth);
  assert.equal(preferredColumnWidth(undefined), TABLE.columnDefaultWidth);
});

test('resolveColumnMinWidth 缺省回退、取整与下限钳制', () => {
  assert.equal(resolveColumnMinWidth(undefined), TABLE.columnMinWidth);
  assert.equal(resolveColumnMinWidth(0), TABLE.columnMinWidth);
  assert.equal(resolveColumnMinWidth(-10), TABLE.columnMinWidth);
  assert.equal(resolveColumnMinWidth(Number.NaN), TABLE.columnMinWidth);
  assert.equal(resolveColumnMinWidth(TABLE.columnMinWidth - 1), TABLE.columnMinWidth);
  assert.equal(resolveColumnMinWidth(96), Math.max(TABLE.columnMinWidth, 96));
  assert.equal(
    resolveColumnMinWidth(96.4),
    Math.max(TABLE.columnMinWidth, 96),
  );
});

test('表格型候选宽度按声明宽总和加边框并受配置范围钳制', () => {
  const layout = resolveSuggestLayout(baseTableInput());
  assert.equal(layout.variant, 'table');
  assert.equal(layout.width, expectedTableWidth(390));
  assert.equal(layout.headerHeight, TABLE.headerHeight);
  assert.equal(layout.rowHeight, TABLE.rowHeight);
  assert.equal(layout.cellPaddingX, TABLE.cellPaddingX);
  assert.equal(
    resolveSuggestLayout(
      baseTableInput({ columns: [{ width: 200 }, { width: 200 }, { width: 200 }, { width: 120 }] }),
    ).width,
    expectedTableWidth(720),
  );
  assert.equal(
    resolveSuggestLayout(
      baseTableInput({ columns: [{ width: 300 }, { width: 300 }, { width: 300 }] }),
    ).width,
    expectedTableWidth(900),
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
    expectedTableWidth(800),
  );
});

test('表格型候选 configWidth 与视口钳制', () => {
  assert.equal(
    resolveSuggestLayout(baseTableInput({ configWidth: TABLE.minWidth - 1 })).width,
    expectedTableWidth(390, TABLE.minWidth - 1),
  );
  assert.equal(
    resolveSuggestLayout(baseTableInput({ configWidth: 600 })).width,
    expectedTableWidth(390, 600),
  );
  assert.equal(
    resolveSuggestLayout(baseTableInput({ configWidth: TABLE.maxWidth + 100 })).width,
    expectedTableWidth(390, TABLE.maxWidth + 100),
  );
  assert.equal(
    resolveSuggestLayout(baseTableInput({ viewportWidth: 375 })).width,
    expectedTableWidth(390, undefined, 375),
  );
  assert.equal(
    resolveSuggestLayout(baseTableInput({ viewportWidth: 200 })).width,
    expectedTableWidth(390, undefined, 200),
  );
  assert.equal(
    resolveSuggestLayout(baseTableInput({ configWidth: 300, viewportWidth: 900 })).width,
    expectedTableWidth(390, 300, 900),
  );
});

test('简单列表型候选宽度对齐锚点并受配置范围钳制', () => {
  const base = {
    anchorWidth: 0,
    viewportWidth: 1280,
    itemCount: 2,
    loading: false,
    truncated: false,
  };
  const listWidth = (anchorWidth: number, configWidth?: number, viewportWidth = 1280) => {
    const cap = Math.min(LIST.maxWidth, viewportWidth - PANEL.margin * 2);
    const minOuter = Math.min(LIST.minWidth, cap);
    const desired =
      configWidth !== undefined
        ? configWidth
        : Math.max(LIST.defaultWidth, Math.min(anchorWidth, LIST.maxWidth));
    return Math.max(minOuter, Math.min(cap, desired));
  };
  assert.equal(resolveSuggestLayout(base).variant, 'list');
  assert.equal(resolveSuggestLayout(base).width, listWidth(0));
  assert.equal(
    resolveSuggestLayout({ ...base, anchorWidth: LIST.maxWidth + 50 }).width,
    listWidth(LIST.maxWidth + 50),
  );
  assert.equal(
    resolveSuggestLayout({ ...base, configWidth: LIST.minWidth + 10 }).width,
    listWidth(0, LIST.minWidth + 10),
  );
  const narrow = resolveSuggestLayout({ ...base, anchorWidth: 500, viewportWidth: 300 });
  assert.equal(narrow.width, listWidth(500, undefined, 300));
  assert.equal(narrow.width <= LIST.maxWidth, true);
  assert.equal(narrow.width >= Math.min(LIST.minWidth, 300 - PANEL.margin * 2), true);
});

test('表格高度契约：空态、加载、行数上限、堆叠行与截断提示', () => {
  const empty = resolveSuggestLayout(baseTableInput({ itemCount: 0 }));
  assert.equal(empty.contentKind, 'empty');
  assert.equal(empty.skeletonRows, TABLE.skeletonRows);
  assert.equal(empty.emptyHeight, TABLE.emptyHeight);
  assert.equal(empty.footerHeight, 0);
  assert.equal(
    empty.nominalPanelHeight,
    PANEL.border + TABLE.headerHeight + TABLE.emptyHeight,
  );

  const loading = resolveSuggestLayout(
    baseTableInput({ itemCount: 0, loading: true }),
  );
  assert.equal(loading.contentKind, 'loading');
  assert.equal(loading.visibleRows, TABLE.skeletonRows);
  assert.equal(
    loading.nominalPanelHeight,
    PANEL.border + TABLE.headerHeight + TABLE.skeletonRows * TABLE.rowHeight,
  );

  const many = resolveSuggestLayout(baseTableInput({ itemCount: 40 }));
  assert.equal(many.contentKind, 'items');
  assert.equal(many.visibleRows, TABLE.maxVisibleRows);
  assert.equal(
    many.nominalPanelHeight,
    PANEL.border + TABLE.headerHeight + TABLE.maxVisibleRows * TABLE.rowHeight,
  );
  assert.equal(many.footerVisible, false);

  const truncated = resolveSuggestLayout(
    baseTableInput({ itemCount: 100, truncated: true }),
  );
  assert.equal(truncated.footerVisible, true);
  assert.equal(truncated.footerHeight, TABLE.footerHeight);
  assert.equal(
    truncated.nominalPanelHeight,
    PANEL.border +
      TABLE.headerHeight +
      TABLE.maxVisibleRows * TABLE.rowHeight +
      TABLE.footerHeight,
  );

  const stacked = resolveSuggestLayout(baseTableInput({ stacked: true, itemCount: 3 }));
  assert.equal(stacked.rowHeight, TABLE.stackedRowHeight);
  assert.equal(
    stacked.nominalPanelHeight,
    PANEL.border + TABLE.headerHeight + 3 * TABLE.stackedRowHeight,
  );

  const truncatedEmpty = resolveSuggestLayout(
    baseTableInput({ itemCount: 0, truncated: true }),
  );
  assert.equal(truncatedEmpty.footerVisible, false);
  assert.equal(truncatedEmpty.footerHeight, 0);
});

test('列表高度契约保持配置中的列表尺寸', () => {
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
  assert.equal(list.rowHeight, LIST.rowHeight);
  assert.equal(list.skeletonRows, LIST.skeletonRows);
  assert.equal(list.emptyHeight, LIST.emptyHeight);
  assert.equal(list.cellPaddingX, LIST.cellPaddingX);
  assert.equal(list.bodyPaddingY, LIST.padY);
  assert.equal(list.visibleRows, Math.min(2, LIST.maxVisibleRows));
  assert.equal(list.scrollContentHeight, LIST.padY + 2 * LIST.rowHeight);
  assert.equal(list.nominalPanelHeight, PANEL.border + LIST.padY + 2 * LIST.rowHeight);

  const listMany = resolveSuggestLayout({ ...base, itemCount: 40 });
  assert.equal(listMany.visibleRows, LIST.maxVisibleRows);

  const listEmpty = resolveSuggestLayout({ ...base, itemCount: 0 });
  assert.equal(listEmpty.emptyHeight, LIST.emptyHeight);
  assert.equal(
    listEmpty.nominalPanelHeight,
    PANEL.border + LIST.emptyHeight + LIST.padY,
  );

  const listLoading = resolveSuggestLayout({ ...base, itemCount: 0, loading: true });
  assert.equal(listLoading.visibleRows, LIST.skeletonRows);
  assert.equal(
    listLoading.nominalPanelHeight,
    PANEL.border + LIST.padY + LIST.skeletonRows * LIST.rowHeight,
  );

  const listTruncated = resolveSuggestLayout({ ...base, itemCount: 100, truncated: true });
  assert.equal(listTruncated.footerHeight, LIST.footerHeight);
  assert.equal(
    listTruncated.nominalPanelHeight,
    PANEL.border +
      LIST.padY +
      LIST.maxVisibleRows * LIST.rowHeight +
      LIST.footerHeight,
  );
});

test('resolveSuggestHeight 按可用高度裁切并量化表格 bodyHeight', () => {
  const layout = resolveSuggestLayout(
    baseTableInput({ itemCount: 20, truncated: true }),
  );
  const full = resolveSuggestHeight(layout, 1000);
  assert.equal(full.panelMaxHeight, layout.nominalPanelHeight);
  assert.equal(full.contentMaxHeight, layout.scrollContentHeight);
  assert.equal(full.bodyHeight, layout.scrollContentHeight);

  const oneRowAvailable =
    PANEL.border + TABLE.footerHeight + TABLE.headerHeight + TABLE.rowHeight;
  const short = resolveSuggestHeight(layout, oneRowAvailable);
  assert.equal(short.panelMaxHeight, oneRowAvailable);
  assert.equal(
    short.contentMaxHeight,
    oneRowAvailable - PANEL.border - TABLE.footerHeight,
  );
  assert.equal(short.bodyHeight, TABLE.headerHeight + TABLE.rowHeight);

  const exactRows = Math.min(3, TABLE.maxVisibleRows);
  const exactAvailable =
    PANEL.border +
    TABLE.footerHeight +
    TABLE.headerHeight +
    exactRows * TABLE.rowHeight;
  const exact = resolveSuggestHeight(layout, exactAvailable);
  assert.equal(exact.contentMaxHeight, TABLE.headerHeight + exactRows * TABLE.rowHeight);
  assert.equal(exact.bodyHeight, exact.contentMaxHeight);

  const noContent = PANEL.border + TABLE.footerHeight;
  const tiny = resolveSuggestHeight(layout, noContent);
  assert.equal(tiny.panelMaxHeight, Math.min(layout.nominalPanelHeight, noContent));
  assert.equal(tiny.contentMaxHeight, 0);
  assert.equal(tiny.bodyHeight, 0);
});

test('resolveSuggestHeight 表格 items 高度按整数行量化且不超可用高度', () => {
  const count = Math.max(2, Math.min(7, TABLE.maxVisibleRows + 1));
  const layout = resolveSuggestLayout(baseTableInput({ itemCount: count }));
  assert.equal(
    layout.scrollContentHeight,
    TABLE.headerHeight + layout.visibleRows * TABLE.rowHeight,
  );
  const full = resolveSuggestHeight(layout, 1000);
  assert.equal(full.bodyHeight, layout.scrollContentHeight);

  const available =
    PANEL.border + TABLE.headerHeight + TABLE.rowHeight + Math.max(0, TABLE.rowHeight - 8);
  const clipped = resolveSuggestHeight(layout, available);
  assert.equal(clipped.contentMaxHeight, available - PANEL.border);
  assert.equal(clipped.bodyHeight, TABLE.headerHeight + TABLE.rowHeight);
  assert.equal(clipped.bodyHeight < clipped.contentMaxHeight, true);
  assert.equal(
    (clipped.bodyHeight - TABLE.headerHeight) % TABLE.rowHeight,
    0,
  );
});

test('resolveSuggestHeight 底部外槽预留参与预算并保持整行量化', () => {
  const layout = resolveSuggestLayout(
    baseTableInput({ itemCount: 20, truncated: true }),
  );
  const reserve = STRIP_LANE;
  const full = resolveSuggestHeight(layout, 1000, suggestConfig, reserve);
  assert.equal(full.panelMaxHeight, layout.nominalPanelHeight + reserve);
  assert.equal(full.contentMaxHeight, layout.scrollContentHeight + reserve);
  assert.equal(full.bodyHeight, layout.scrollContentHeight + reserve);

  const rows = Math.max(1, Math.min(2, TABLE.maxVisibleRows));
  const available =
    PANEL.border +
    TABLE.footerHeight +
    TABLE.headerHeight +
    rows * TABLE.rowHeight +
    reserve;
  const exact = resolveSuggestHeight(layout, available, suggestConfig, reserve);
  assert.equal(exact.contentMaxHeight, TABLE.headerHeight + rows * TABLE.rowHeight + reserve);
  assert.equal(exact.bodyHeight, exact.contentMaxHeight);
  assert.equal(
    (exact.bodyHeight - reserve - TABLE.headerHeight) % TABLE.rowHeight,
    0,
  );

  const extra = Math.max(0, TABLE.rowHeight - 4);
  const partial = resolveSuggestHeight(
    layout,
    available + extra,
    suggestConfig,
    reserve,
  );
  assert.equal(partial.bodyHeight, exact.bodyHeight);

  const rows3 = Math.max(1, Math.min(3, TABLE.maxVisibleRows));
  const available3 =
    PANEL.border +
    TABLE.footerHeight +
    TABLE.headerHeight +
    rows3 * TABLE.rowHeight +
    reserve;
  const three = resolveSuggestHeight(layout, available3, suggestConfig, reserve);
  assert.equal(
    three.bodyHeight,
    TABLE.headerHeight + rows3 * TABLE.rowHeight + reserve,
  );

  const noReserve = resolveSuggestHeight(layout, 1000, suggestConfig, 0);
  assert.equal(noReserve.bodyHeight, layout.scrollContentHeight);

  const list = resolveSuggestLayout({
    columns: [],
    anchorWidth: 200,
    viewportWidth: 1280,
    itemCount: 20,
    loading: false,
    truncated: false,
  });
  const listHeight = resolveSuggestHeight(list, 1000, suggestConfig, reserve);
  assert.equal(listHeight.bodyHeight, list.scrollContentHeight);
});

test('多选模式增加选择列宽度、footer 恒显且高度预算量化', () => {
  const demoColumns = [
    { width: 180 },
    { width: 180 },
    { width: 72 },
    { width: 96 },
    { width: 96 },
    { width: 176 },
  ];
  const single = resolveSuggestLayout(baseTableInput({ columns: demoColumns, itemCount: 20 }));
  const multiple = resolveSuggestLayout(
    baseTableInput({ columns: demoColumns, itemCount: 20, selectionMode: 'multiple' }),
  );
  assert.equal(single.width, expectedTableWidth(800));
  assert.equal(multiple.width, expectedTableWidth(800, undefined, 1280, SELECTION_COLUMN_WIDTH));
  assert.equal(multiple.width <= TABLE.maxWidth, true);
  assert.equal(single.footerVisible, false);
  assert.equal(multiple.footerVisible, true);
  assert.equal(multiple.footerHeight, TABLE.footerHeight);
  assert.equal(
    multiple.nominalPanelHeight,
    single.nominalPanelHeight + TABLE.footerHeight,
  );

  const rows = Math.max(1, Math.min(2, TABLE.maxVisibleRows));
  const available =
    PANEL.border +
    TABLE.footerHeight +
    TABLE.headerHeight +
    rows * TABLE.rowHeight;
  const height = resolveSuggestHeight(multiple, available, suggestConfig);
  assert.equal(
    height.bodyHeight,
    TABLE.headerHeight + rows * TABLE.rowHeight,
  );

  const empty = resolveSuggestLayout(
    baseTableInput({ columns: demoColumns, itemCount: 0, selectionMode: 'multiple' }),
  );
  assert.equal(empty.footerVisible, false);
  const loading = resolveSuggestLayout(
    baseTableInput({
      columns: demoColumns,
      itemCount: 0,
      loading: true,
      selectionMode: 'multiple',
    }),
  );
  assert.equal(loading.footerVisible, false);
  const list = resolveSuggestLayout({
    columns: [],
    anchorWidth: 200,
    viewportWidth: 1280,
    itemCount: 20,
    loading: false,
    truncated: false,
    selectionMode: 'multiple',
  });
  assert.equal(list.variant, 'list');
  assert.equal(list.footerVisible, true);
});

test('可切换模式始终预留选择列宽度并恒显 footer，加载/空态也稳定', () => {
  const demoColumns = [
    { width: 180 },
    { width: 180 },
    { width: 72 },
    { width: 96 },
    { width: 96 },
    { width: 176 },
  ];
  const single = resolveSuggestLayout(
    baseTableInput({
      columns: demoColumns,
      itemCount: 20,
      selectionMode: 'single',
      modeSwitchable: true,
    }),
  );
  const multiple = resolveSuggestLayout(
    baseTableInput({
      columns: demoColumns,
      itemCount: 20,
      selectionMode: 'multiple',
      modeSwitchable: true,
    }),
  );
  assert.equal(
    single.width,
    expectedTableWidth(800, undefined, 1280, SELECTION_COLUMN_WIDTH),
  );
  assert.equal(multiple.width, single.width);
  assert.equal(single.footerVisible, true);
  assert.equal(multiple.footerVisible, true);
  assert.equal(single.nominalPanelHeight, multiple.nominalPanelHeight);

  const loading = resolveSuggestLayout(
    baseTableInput({
      columns: demoColumns,
      itemCount: 0,
      loading: true,
      selectionMode: 'single',
      modeSwitchable: true,
    }),
  );
  const empty = resolveSuggestLayout(
    baseTableInput({
      columns: demoColumns,
      itemCount: 0,
      selectionMode: 'multiple',
      modeSwitchable: true,
    }),
  );
  assert.equal(loading.footerVisible, true);
  assert.equal(empty.footerVisible, true);
  assert.equal(loading.footerHeight, TABLE.footerHeight);
  assert.equal(empty.footerHeight, TABLE.footerHeight);
});

test('resolveSuggestHeight 表格 loading 量化、empty 与列表保持原行为', () => {
  const loading = resolveSuggestLayout(baseTableInput({ itemCount: 0, loading: true }));
  const loadingAvailable = PANEL.border + TABLE.headerHeight + TABLE.rowHeight;
  const loaded = resolveSuggestHeight(loading, loadingAvailable);
  assert.equal(loaded.contentMaxHeight, loadingAvailable - PANEL.border);
  assert.equal(loaded.bodyHeight, TABLE.headerHeight + TABLE.rowHeight);

  const empty = resolveSuggestLayout(baseTableInput({ itemCount: 0 }));
  const emptyFit = resolveSuggestHeight(empty, 1000);
  assert.equal(emptyFit.bodyHeight, empty.scrollContentHeight);
  const emptyAvailable = PANEL.border + 40;
  const emptyShort = resolveSuggestHeight(empty, emptyAvailable);
  assert.equal(emptyShort.bodyHeight, emptyAvailable - PANEL.border);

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
  const listAvailable = PANEL.border + 40;
  const listShort = resolveSuggestHeight(list, listAvailable);
  assert.equal(listShort.bodyHeight, listAvailable - PANEL.border);
});

test('自定义配置贯穿布局与高度策略，无需改逻辑', () => {
  const custom = normalizeSuggestConfig({
    panel: { border: 4, margin: 10 },
    table: {
      minWidth: 600,
      maxWidth: 900,
      headerHeight: 44,
      rowHeight: 48,
      stackedRowHeight: 68,
      maxVisibleRows: 3,
      minVisibleRows: 1,
      emptyHeight: 180,
      skeletonRows: 2,
      footerHeight: 40,
      cellPaddingX: 16,
      columnDefaultWidth: 140,
      columnMinWidth: 72,
      viewportFitRows: true,
    },
  });
  const layout = resolveSuggestLayout(baseTableInput({ itemCount: 20, truncated: true }), custom);
  assert.equal(layout.width, 600);
  assert.equal(layout.headerHeight, 44);
  assert.equal(layout.rowHeight, 48);
  assert.equal(layout.visibleRows, 3);
  assert.equal(layout.cellPaddingX, 16);
  assert.equal(layout.footerHeight, 40);
  assert.equal(layout.nominalPanelHeight, 4 + 44 + 3 * 48 + 40);
  assert.equal(
    resolveColumnMinWidth(undefined, custom.table.columnMinWidth),
    72,
  );

  const quantizedAvailable =
    custom.panel.border +
    custom.table.footerHeight +
    custom.table.headerHeight +
    custom.table.rowHeight;
  const quantized = resolveSuggestHeight(layout, quantizedAvailable, custom);
  assert.equal(
    quantized.bodyHeight,
    custom.table.headerHeight + custom.table.rowHeight,
  );

  const raw = normalizeSuggestConfig({
    table: { viewportFitRows: false },
  });
  const rawLayout = resolveSuggestLayout(baseTableInput({ itemCount: 20, truncated: true }), raw);
  const rawAvailable =
    raw.panel.border +
    raw.table.footerHeight +
    raw.table.headerHeight +
    raw.table.rowHeight +
    20;
  const rawHeight = resolveSuggestHeight(rawLayout, rawAvailable, raw);
  assert.equal(rawHeight.bodyHeight, rawHeight.contentMaxHeight);
});
