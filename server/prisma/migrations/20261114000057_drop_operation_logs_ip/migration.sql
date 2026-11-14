-- 删除 operation_logs.ip：IP 仅用于审计展示，局域网实名场景无消费方
ALTER TABLE "operation_logs" DROP COLUMN "ip";
