-- CreateEnum
CREATE TYPE "BrandStatus" AS ENUM ('enabled', 'disabled');

-- CreateEnum
CREATE TYPE "CategoryStatus" AS ENUM ('enabled', 'disabled');

-- AlterTable
ALTER TABLE "brands" ADD COLUMN     "sort_order" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "status" "BrandStatus" NOT NULL DEFAULT 'enabled';

-- AlterTable
ALTER TABLE "categories" ADD COLUMN     "status" "CategoryStatus" NOT NULL DEFAULT 'enabled';
