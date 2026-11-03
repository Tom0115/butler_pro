-- 幂等键绑定请求体（2026-11-03 审查）：此前 (scope, key) 只看键不看内容，同一个键换了内容再提交会被原样回放首次响应——前端以为保存成功、
-- 实际新内容没落库；租约到期后同键重试又会让「内容已改过」的提交整笔重跑一次（同 payload 撞 dup_key 报成别人的商品、改了字段则多一条近似重复档）。
-- 列可空：加列之前的历史行无从追溯，回收时按旧行为放行（request_hash IS NULL 视为「未知」），24h 保留期过后自然消失。
ALTER TABLE "idempotency_keys" ADD COLUMN "request_hash" VARCHAR(64);
