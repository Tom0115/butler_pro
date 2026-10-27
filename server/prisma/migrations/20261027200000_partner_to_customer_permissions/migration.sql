-- 权限码改名 partner.* → customer.*（2026-10-27，客户域独享命名）
-- 坑 61 人工审查：本迁移手写，不含任何 DROP INDEX；不得用 migrate dev 产物覆盖
-- （schema 外手工建的 trgm 全文检索索引会被当漂移要求删除）。
--
-- 单阶段替换：同一次迁移内既加新码也删旧码，不留"两套同义码并存"的双码期。
--
-- 匹配方式按**权限内容**而非角色名：DB 里的角色名是中文（'管理员' / '店员'，见 seed.ts），
-- 按 'admin' 匹配会静默不命中 → 这里只认 jsonb 数组里的旧码本身，与角色名解耦。
--
-- 数组元素级替换（不是 || 追加）：展开数组 → CASE 映射旧码 → 按 ordinality 保序聚合回数组。
-- 保序很重要：直接用 jsonb_agg(DISTINCT ...) 会重排整个权限数组，diff 噪声大且无必要。
--
-- 幂等：WHERE 只筛含旧码的角色，重复 deploy 不再命中。

UPDATE "roles" r
SET "permissions" = x."new_permissions"
FROM (
  SELECT
    r2."id" AS role_id,
    jsonb_agg(
      CASE
        WHEN e."value" = '"partner.view"'::jsonb THEN '"customer.view"'::jsonb
        WHEN e."value" = '"partner.manage"'::jsonb THEN '"customer.manage"'::jsonb
        ELSE e."value"
      END
      ORDER BY e."ord"
    ) AS "new_permissions"
  FROM "roles" r2
  CROSS JOIN LATERAL jsonb_array_elements(r2."permissions") WITH ORDINALITY AS e("value", "ord")
  WHERE r2."permissions" @> '"partner.view"'::jsonb
     OR r2."permissions" @> '"partner.manage"'::jsonb
  GROUP BY r2."id"
) x
WHERE r."id" = x.role_id;
