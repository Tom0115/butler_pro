-- 客户停用 + 信用额度（2026-09-24，①客户域增强）：
-- status：停用 = 退出开单候选与随手建，历史单据/余额/收款不受影响——流失客户唯一干净退出
--（被单据引用不可删 FK Restrict），与品牌/单位同构；存量客户全部回填 enabled
-- credit_limit：赊账上限（开单赊账软提示"请确认你是有意的"，不拦截）；null = 不限

-- CreateEnum
CREATE TYPE "CustomerStatus" AS ENUM ('enabled', 'disabled');

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "status" "CustomerStatus" NOT NULL DEFAULT 'enabled',
ADD COLUMN     "credit_limit" DECIMAL(12, 2);
