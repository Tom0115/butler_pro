import type { ThemeConfig } from 'antdv-next';
import { colorTokens } from './colors.ts';
import { componentTokens } from './components.ts';
import { baseTokens } from './typography.ts';

export const themeConfig: ThemeConfig = {
  token: { ...baseTokens, ...colorTokens },
  components: componentTokens,
  hashed: false,
};
