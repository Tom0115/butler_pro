export const scaleSpec = {
  font: {
    sans: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC", sans-serif',
    mono: 'ui-monospace, "Cascadia Mono", Consolas, "SF Mono", Menlo, "Liberation Mono", monospace',
  },
  fontWeight: {
    strong: '600',
  },
  text: {
    11: { size: '11px', lineHeight: '16px' },
    12: { size: '12px', lineHeight: '18px' },
    13: { size: '13px', lineHeight: '20px' },
    14: { size: '14px', lineHeight: '22px' },
    16: { size: '16px', lineHeight: '24px' },
    18: { size: '18px', lineHeight: '26px' },
    20: { size: '20px', lineHeight: '28px' },
    24: { size: '24px', lineHeight: '32px' },
    30: { size: '30px', lineHeight: '38px' },
  },
  spacingUnit: '4px',
  spacing: {
    2: '2px',
    4: '4px',
    8: '8px',
    12: '12px',
    16: '16px',
    20: '20px',
    24: '24px',
    32: '32px',
    40: '40px',
    48: '48px',
  },
  container: {
    form: '1040px',
    formNarrow: '720px',
    doc: '1160px',
  },
  layout: {
    header: 48,
    tabbar: 40,
    sidebar: 208,
    sidebarCollapsed: 64,
  },
  radius: {
    xs: '2px',
    sm: '4px',
    md: '6px',
    lg: '8px',
    xl: '12px',
  },
  motion: {
    fast: '120ms',
    base: '200ms',
    slow: '300ms',
    easeStandard: 'cubic-bezier(0.4, 0, 0.2, 1)',
    easeExit: 'cubic-bezier(0.4, 0, 1, 1)',
  },
  zIndex: {
    dropdown: 1000,
    sticky: 1020,
    drawer: 1040,
    modal: 1060,
    toast: 1080,
  },
} as const;

export type ScaleTokens = typeof scaleSpec;
