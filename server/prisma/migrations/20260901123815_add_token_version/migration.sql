-- DropForeignKey
ALTER TABLE "brands" DROP CONSTRAINT "brands_creator_id_fkey";

-- AlterTable
ALTER TABLE "brands" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "units" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "token_version" INTEGER NOT NULL DEFAULT 0;

-- AddForeignKey
ALTER TABLE "brands" ADD CONSTRAINT "brands_creator_id_fkey" FOREIGN KEY ("creator_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
