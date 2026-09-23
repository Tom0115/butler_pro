-- CreateEnum
CREATE TYPE "UnitStatus" AS ENUM ('enabled', 'disabled');

-- AlterTable
ALTER TABLE "units" ADD COLUMN     "status" "UnitStatus" NOT NULL DEFAULT 'enabled';
