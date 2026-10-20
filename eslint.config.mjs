import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import importPlugin from 'eslint-plugin-import';
import pluginVue from 'eslint-plugin-vue';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/generated/**',
      'server/prisma/migrations/**',
    ],
  },
  tseslint.configs.recommended,
  prettier,
  ...pluginVue.configs['flat/recommended'],
  {
    files: ['**/*.ts', '**/*.tsx'],
    plugins: { import: importPlugin },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['error', { allow: ['log', 'warn', 'error'] }],
      // 机器强制：循环依赖直接 lint 报错（9.2 规则；曾致 server 启动即崩）
      'import/no-cycle': ['error', { maxDepth: 6 }],
    },
  },
  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        extraFileExtensions: ['.vue'],
        sourceType: 'module',
      },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['error', { allow: ['log', 'warn', 'error'] }],
      // 页面组件按路由命名（login/dashboard/…），单词名不适用
      'vue/multi-word-component-names': 'off',
      // 约定（2026-09-15）：组件文件 PascalCase、模板内 kebab-case
      'vue/component-name-in-template-casing': ['error', 'kebab-case'],
    },
  },
  {
    // NestJS 依赖注入经 emitDecoratorMetadata 要求值导入，
    // consistent-type-imports 看不见装饰器元数据发射，会误报并诱导出破坏 DI 的改动
    files: ['server/src/**/*.ts'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },
  {
    // 机器强制（坑 72）：业务代码禁读进程本地时区——本地 getter / toLocale* 渲染随进程 TZ
    // 漂移，生产容器默认 UTC 即全员慢 8 小时。时刻→东八区字符串、日历日推算一律走
    // server common/utils/date.ts（UTC getter + 固定偏移，date.test.ts 双时区锚定）
    files: ['server/src/**/*.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        ...['getDate', 'getDay', 'getFullYear', 'getHours', 'getMilliseconds', 'getMinutes', 'getMonth', 'getSeconds', 'getTimezoneOffset'].map((property) => ({
          property,
          message: '进程本地时区 getter 禁用（坑 72），一律走 common/utils/date.ts',
        })),
        ...['toLocaleDateString', 'toLocaleString', 'toLocaleTimeString'].map((property) => ({
          property,
          message: '本地化渲染随进程 TZ 漂移（坑 72），一律走 common/utils/date.ts',
        })),
      ],
    },
  },
);
