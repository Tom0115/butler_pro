CREATE SCHEMA IF NOT EXISTS "public";

CREATE TYPE "public"."BrandStatus" AS ENUM ('enabled', 'disabled');
CREATE TYPE "public"."CustomerStatus" AS ENUM ('enabled', 'disabled');
CREATE TYPE "public"."PriceTarget" AS ENUM ('sale', 'purchase');
CREATE TYPE "public"."ProductStatus" AS ENUM ('enabled', 'disabled');
CREATE TYPE "public"."SaleReturnStatus" AS ENUM ('completed', 'cancelled');
CREATE TYPE "public"."SalesInvoiceType" AS ENUM ('none', 'general', 'special');
CREATE TYPE "public"."SalesOrderStatus" AS ENUM ('completed', 'cancelled');
CREATE TYPE "public"."SettlementType" AS ENUM ('cash', 'credit');
CREATE TYPE "public"."UnitStatus" AS ENUM ('enabled', 'disabled');
CREATE TYPE "public"."UserStatus" AS ENUM ('enabled', 'disabled');
