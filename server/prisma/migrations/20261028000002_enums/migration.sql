-- ===========================================================================
-- 枚举类型（enums）
-- ===========================================================================
--
-- 域 enums —— 对应 prisma/schema 下的域文件，实体一一对应。
--
-- 表：（本迁移不建表）
-- 枚举：BrandStatus / CustomerStatus / OpeningDebtStatus / PaymentStatus / PriceTarget / ProductStatus / PurchaseStatus / SaleReturnStatus / SalesInvoiceType / SalesOrderStatus / SettlementType / StocktakeStatus / UnitStatus / UserStatus
-- 索引 0 个，CHECK 0 个，外键 0 个
--
-- **必须独立成一个迁移且排在所有建表之前**：枚举之间有跨域引用——sale 域的 sales_orders / sale_return_orders 用了 fund 域的 SettlementType，把它塞进任一业务域都会让后建的那个域找不到类型（42704）。
-- ===========================================================================

-- Name: BrandStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BrandStatus" AS ENUM (
    'enabled',
    'disabled'
);


-- Name: CustomerStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CustomerStatus" AS ENUM (
    'enabled',
    'disabled'
);


-- Name: OpeningDebtStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."OpeningDebtStatus" AS ENUM (
    'completed',
    'cancelled'
);


-- Name: PaymentStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PaymentStatus" AS ENUM (
    'completed',
    'cancelled'
);


-- Name: PriceTarget; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PriceTarget" AS ENUM (
    'sale',
    'purchase'
);


-- Name: ProductStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ProductStatus" AS ENUM (
    'enabled',
    'disabled'
);


-- Name: PurchaseStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PurchaseStatus" AS ENUM (
    'completed',
    'cancelled'
);


-- Name: SaleReturnStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SaleReturnStatus" AS ENUM (
    'completed',
    'cancelled'
);


-- Name: SalesInvoiceType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SalesInvoiceType" AS ENUM (
    'none',
    'general',
    'special'
);


-- Name: SalesOrderStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SalesOrderStatus" AS ENUM (
    'pending',
    'completed',
    'cancelled'
);


-- Name: SettlementType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SettlementType" AS ENUM (
    'cash',
    'credit'
);


-- Name: StocktakeStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."StocktakeStatus" AS ENUM (
    'draft',
    'confirmed',
    'cancelled'
);


-- Name: UnitStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."UnitStatus" AS ENUM (
    'enabled',
    'disabled'
);


-- Name: UserStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."UserStatus" AS ENUM (
    'enabled',
    'disabled'
);


SET default_tablespace = '';

SET default_table_access_method = heap;
