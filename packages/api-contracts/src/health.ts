import { z } from 'zod';
import { defineEndpoint } from './endpoint.js';

// ---------------------------------------------------------------------------
// 首批契约：健康检查（GET /api/health，compose healthcheck 与探活直开用）
// ---------------------------------------------------------------------------

export const HealthSchema = z.object({
  status: z.literal('ok'),
  time: z.string(), // 'YYYY-MM-DD HH:mm:ss'，见 api.md 时间序列化约定
  version: z.string(),
});

export type Health = z.infer<typeof HealthSchema>;

export const healthContracts = {
  check: defineEndpoint('GET', '/health', { response: HealthSchema }),
};
