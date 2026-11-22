import { z } from 'zod';
import { defineEndpoint } from './core/endpoint.js';

// 首批契约：健康检查（GET /api/health，compose healthcheck 与探活直开用）

export const HEALTH_STATUS = {
  OK: 'ok',
} as const;

export type HealthStatus = (typeof HEALTH_STATUS)[keyof typeof HEALTH_STATUS];

export const HEALTH_DB_STATUS = {
  OK: 'ok',
  DOWN: 'down',
} as const;

export type HealthDbStatus = (typeof HEALTH_DB_STATUS)[keyof typeof HEALTH_DB_STATUS];

export const HealthDtoSchema = z.object({
  status: z.literal(HEALTH_STATUS.OK),
  time: z.string(), // 'YYYY-MM-DD HH:mm:ss'，见 backend.md 时间序列化约定
  version: z.string(),
  // 数据库连通性：此前 health 只回静态 ok，进程活着但 DB 断了也报健康（compose/nginx 继续把流量打进来）；补一个真实探活（SELECT 1）。
  db: z.enum([HEALTH_DB_STATUS.OK, HEALTH_DB_STATUS.DOWN]),
});

export type HealthDto = z.infer<typeof HealthDtoSchema>;

export const healthContracts = {
  check: defineEndpoint('GET', '/health', { response: HealthDtoSchema }),
};
