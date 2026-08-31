import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import importPlugin from 'eslint-plugin-import';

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
    // NestJS 依赖注入经 emitDecoratorMetadata 要求值导入，
    // consistent-type-imports 看不见装饰器元数据发射，会误报并诱导出破坏 DI 的改动
    files: ['server/src/**/*.ts'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },
);
