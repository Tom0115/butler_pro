// Prisma 7 配置：migrate 使用的连接 URL 从环境变量读取（运行时连接由 driver adapter 传入 PrismaClient）
// Prisma 7 不再自动加载 .env，需显式引入
import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: env('DATABASE_URL'),
  },
});
