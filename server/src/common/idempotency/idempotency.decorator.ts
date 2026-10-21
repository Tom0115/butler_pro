import { SetMetadata } from '@nestjs/common';

/**
 * 幂等键请求头（2026-10-21 审计加固）。
 *
 * 客户端为**每一次"提交意图"**生成一个 UUID，重试时沿用同一个；
 * 服务端据此保证「同一次请求只生效一次」——首次执行并记录响应，
 * 重复请求原样回放首次结果，不再执行业务。
 *
 * 与「前端按钮 loading 置灰」的区别：那是体验层的概率性防重（双击够快、
 * 网络重放、绕过 UI 直接调接口都会漏），本机制是契约层保证。
 */
export const IDEMPOTENCY_HEADER = 'x-idempotency-key';

/** 标记该端点需要幂等保护（配合 IdempotencyGuard 使用） */
export const IDEMPOTENT_KEY = 'idempotent';
export const Idempotent = () => SetMetadata(IDEMPOTENT_KEY, true);
