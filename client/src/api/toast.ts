import { createDiscreteApi, dateZhCN, zhCN } from 'naive-ui';
import { naiveThemeOverrides } from '@/styles/adapters/naive/theme';

export const configProviderProps = {
  themeOverrides: naiveThemeOverrides,
  locale: zhCN,
  dateLocale: dateZhCN,
};

const discrete = createDiscreteApi(['message', 'dialog', 'notification'], {
  configProviderProps: {
    themeOverrides: naiveThemeOverrides,
    locale: zhCN,
    dateLocale: dateZhCN,
  },
});

export const message = discrete.message;
export const dialog = discrete.dialog;
export const notification = discrete.notification;
