-- 用户状态升级为数据库枚举（9.3 常量规范：封闭集合 DB 层锁死取值）
DO $$ BEGIN
  CREATE TYPE "UserStatus" AS ENUM ('enabled', 'disabled');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE "users" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "users" ALTER COLUMN "status" TYPE "UserStatus" USING "status"::"UserStatus";
ALTER TABLE "users" ALTER COLUMN "status" SET DEFAULT 'enabled'::"UserStatus";
