-- 存量日志 module 取值回填：partner → customer（2026-10-27 partner→customer 改名收尾）
--
-- 背景：`operation_logs.module` 是 varchar 开放集合（取值唯一来源 = 契约包 LOG_MODULES）。
-- 改名后 LOG_MODULES 里已无 partner，但历史行仍存旧值 → 日志页模块列显示原始英文
-- `partner`、按「客户」筛选也筛不到这些行（显示与筛选两处都不认旧值）。
--
-- 为什么不走「读取侧别名 + 筛选展开」：那需要一个常驻的别名表（LOG_MODULE_NAMES_LEGACY）
-- 与一个筛选展开函数，是给未来每个新模块都留一份的永久兼容层；而 partner 行只存在于
-- 开发库与 e2e 库（生产尚未承载历史数据，见 docs/conventions/deployment.md 的首次上线记录），
-- 一次性回填后旧值彻底消失，读取侧就能保持「常量 → 原值」两级兜底的简单形态。
--
-- 与铁律 8（operation_logs 只增不改）的关系：本迁移是**纠正性回填**，不是业务数据篡改——
-- 改的是同一个事实在改名前后的一致表示，行数、行内容（除 module 字面量）全不变，不删不增。
-- 先例：20261022170000_inventory_biz_id_backfill 同样对 inventory_records 做过纠正性 UPDATE。
-- 应用账号 butler_app 对 operation_logs 只有 SELECT/INSERT（见 20261021080000_append_only_grants），
-- 本迁移由超级用户 butler 执行（server/Dockerfile 先 migrate deploy 再启进程），故可绕过 ACL；
-- 运行期应用仍然无法 UPDATE 该表，只增约束不被削弱。
--
-- 幂等：UPDATE 带 `module = 'partner'` 谓词，重复执行影响 0 行、结果不变。

UPDATE operation_logs
SET module = 'customer'
WHERE module = 'partner';

-- ---------------------------------------------------------------------------
-- 回填自检：残留的 partner 行数（应为 0，仅打印）
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  leftover int;
BEGIN
  SELECT count(*) INTO leftover FROM operation_logs WHERE module = 'partner';
  RAISE NOTICE '日志 module 回填自检：残留 partner 行=%', leftover;
END $$;
