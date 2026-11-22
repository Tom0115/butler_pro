-- DropForeignKey
ALTER TABLE "users" DROP CONSTRAINT "users_role_id_fkey";

-- DropIndex
DROP INDEX "users_role_id_idx";

-- AlterTable
ALTER TABLE "users" DROP COLUMN "must_change_password",
DROP COLUMN "role_id";

-- DropTable
DROP TABLE "roles";
