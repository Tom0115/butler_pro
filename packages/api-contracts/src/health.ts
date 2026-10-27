import { z } from 'zod';
import { defineEndpoint } from './core/endpoint.js';

// ---------------------------------------------------------------------------
// 首批契约：健康检查（GET /api/health，compose healthcheck 与探活直开用）
// ---------------------------------------------------------------------------

export const HealthSchema = z.object({
  status: z.literal('ok'),
  time: z.string(), // 'YYYY-MM-DD HH:mm:ss'，见 api.md 时间序列化约定
  version: z.string(),
  /**
   * 数据库连通性（2026-10-21 审计补）：此前 health 只回静态 ok，**进程活着但 DB 断了
   * 也报健康**，compose/nginx 会继续把流量打进来。补一个真实探活（SELECT 1）。
   */
  db: z.enum(['ok', 'down']),
});

export type Health = z.infer<typeof HealthSchema>;

export const healthContracts = {
  check: defineEndpoint('GET', '/health', { response: HealthSchema }),
};
