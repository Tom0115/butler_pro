export type BridgeEntry = readonly [utility: `--color-${string}`, variable: `--bp-${string}`];

function hueBridge(name: 'primary' | 'success' | 'warning' | 'error' | 'info'): BridgeEntry[] {
  return [
    [`--color-${name}`, `--bp-${name}`],
    [`--color-${name}-hover`, `--bp-${name}-hover`],
    [`--color-${name}-pressed`, `--bp-${name}-pressed`],
    [`--color-${name}-bg`, `--bp-${name}-bg`],
    [`--color-${name}-surface`, `--bp-${name}-surface`],
    [`--color-${name}-border`, `--bp-${name}-border`],
    [`--color-${name}-text`, `--bp-${name}-text`],
  ];
}

export const colorBridge: readonly BridgeEntry[] = [
  ['--color-canvas', '--bp-surface-canvas'],
  ['--color-surface', '--bp-surface-card'],
  ['--color-surface-sunken', '--bp-surface-sunken'],
  ['--color-surface-hover', '--bp-surface-hover'],
  ['--color-surface-selected', '--bp-surface-selected'],
  ['--color-surface-disabled', '--bp-surface-disabled'],
  ['--color-surface-dark', '--bp-surface-dark'],
  ['--color-surface-dark-deep', '--bp-surface-dark-deep'],
  ['--color-surface-mask', '--bp-surface-mask'],
  ['--color-strong', '--bp-ink-strong'],
  ['--color-body', '--bp-ink-body'],
  ['--color-secondary', '--bp-ink-secondary'],
  ['--color-aux', '--bp-ink-aux'],
  ['--color-placeholder', '--bp-ink-placeholder'],
  ['--color-disabled', '--bp-ink-disabled'],
  ['--color-inverse', '--bp-ink-inverse'],
  ['--color-inverse-weak', '--bp-ink-inverse-weak'],
  ['--color-divider', '--bp-line-divider'],
  ['--color-control', '--bp-line-control'],
  ['--color-control-hover', '--bp-line-control-hover'],
  ['--color-interactive', '--bp-line-interactive'],
  ...hueBridge('primary'),
  ...hueBridge('success'),
  ...hueBridge('warning'),
  ...hueBridge('error'),
  ...hueBridge('info'),
];
