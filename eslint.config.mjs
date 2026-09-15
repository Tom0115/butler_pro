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
      'client-react-legacy/**',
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
);
