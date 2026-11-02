import { SetMetadata } from '@nestjs/common';

// 幂等键请求头：客户端为每次“提交意图”生成 UUID、重试沿用，服务端同键只生效一次并原样回放（契约层保证，非前端按钮置灰）
export const IDEMPOTENCY_HEADER = 'x-idempotency-key';

// 标记该端点需要幂等保护（配合 IdempotencyGuard 使用）
export const IDEMPOTENT_KEY = 'idempotent';
export const Idempotent = () => SetMetadata(IDEMPOTENT_KEY, true);
