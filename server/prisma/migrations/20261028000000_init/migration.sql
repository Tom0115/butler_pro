-- ===========================================================================
-- 初始建库（squash：68 个历史迁移 → 1 个）
-- ===========================================================================
--
-- 生成方式（**唯一正确姿势**）：见 docs/conventions/structure.md 的「迁移铁律」。
--   ① 用 squash 前的历史迁移在空库跑一遍（实测 63 clean + 5 幂等 NOTICE + 0 失败）
--   ② 对该库 `pg_dump --schema-only --no-owner --no-privileges` 取 DDL
--   ③ 剥掉 psql 元命令（\restrict / \unrestrict）与 `set_config('search_path','')`
--   ④ 前面补角色段、后面补权限段与数据回填段
--
-- **为什么必须用 pg_dump 而不是 `prisma migrate diff --from-empty --to-schema`**：
-- schema 是声明式目标态，表达不了下列 24 个对象，用 prisma diff 取源会**静默丢光**
-- （不报错，只是索引/约束消失，功能悄悄降级）：
--   · 14 个 CHECK 约束：opening_debts_amount_positive、payments_write_off_non_negative、
--     purchase_items_amounts_non_negative / qty_positive、purchase_orders_amount_non_negative、
--     sale_return_items_amounts_non_negative / qty_positive / rates_in_range、
--     sale_return_orders_amount_non_negative、sales_order_items_amounts_non_negative /
--     qty_positive / rates_in_range、sales_orders_amounts_non_negative、
--     stocktaking_items_actual_qty_non_negative
--   · 10 个索引：brands_name_lower_key、units_name_lower_key、categories_name_root_key、
--     categories_name_parent_key、categories_name_root_lower_key、categories_name_parent_lower_key、
--     products_search_text_trgm_idx、sales_order_items_search_text_trgm_idx、
--     sale_return_items_search_text_trgm_idx、stocktakings_one_draft
--   · pg_trgm 扩展 + 两个角色的整套 GRANT / REVOKE / ALTER OWNER / DEFAULT PRIVILEGES
--
-- 最易踩的一条：schema 里 Category 只有 @@index([parentId])，**没有 @@unique**——
-- 分类的同名同级不可重、大小写不敏感唯一，100% 只活在下方的部分唯一索引里。
-- 同理 Stocktaking 的「同时只能有一张 draft 单」也只靠 stocktakings_one_draft 这个
-- `CREATE UNIQUE INDEX ... ON ((true)) WHERE status = 'draft'`。
--
-- 被 squash 掉的 68 个迁移仍可从 git 历史取回：
--   git show <squash 前的 commit>:server/prisma/migrations/<迁移名>/migration.sql
-- 其中「历史数据纠正」类（销售税额/应收口径/权限码追加等 UPDATE）**未并入**本文件：
-- 它们修正的是只存在于演进过程中的旧行，全新库没有这些行；角色权限由 seed.ts 用
-- 契约包 ROLE_PERMISSIONS 直接建，无需迁移历史补丁。
--
-- 本文件分四段，**顺序不可换**：
--   一、角色（必须在建表前，表属主要转给它）
--   二、建库 DDL（扩展 + 类型 + 表 + 序列 + 索引 + CHECK + 外键）
--   三、属主与权限（属主转 butler_migrate → 再 GRANT/REVOKE）
--   四、数据回填（空库上是 no-op，保留幂等体以覆盖"带数据建库"的场景）
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 一、角色（幂等；密码不在此硬编码，由部署侧 ALTER ROLE ... PASSWORD 注入）
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'butler_migrate') THEN
    CREATE ROLE butler_migrate LOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'butler_app') THEN
    CREATE ROLE butler_app LOGIN;
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 二、建库 DDL（pg_dump --schema-only 原样，含扩展/类型/表/序列/索引/CHECK/外键）
-- ---------------------------------------------------------------------------

--
-- Name: pg_trgm; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;


--
-- Name: EXTENSION pg_trgm; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';


--
-- Name: BrandStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."BrandStatus" AS ENUM (
    'enabled',
    'disabled'
);


--
-- Name: CustomerStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CustomerStatus" AS ENUM (
    'enabled',
    'disabled'
);


--
-- Name: OpeningDebtStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."OpeningDebtStatus" AS ENUM (
    'completed',
    'cancelled'
);


--
-- Name: PaymentStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PaymentStatus" AS ENUM (
    'completed',
    'cancelled'
);


--
-- Name: PriceTarget; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PriceTarget" AS ENUM (
    'sale',
    'purchase'
);


--
-- Name: ProductStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ProductStatus" AS ENUM (
    'enabled',
    'disabled'
);


--
-- Name: PurchaseStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."PurchaseStatus" AS ENUM (
    'completed',
    'cancelled'
);


--
-- Name: SaleReturnStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SaleReturnStatus" AS ENUM (
    'completed',
    'cancelled'
);


--
-- Name: SalesInvoiceType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SalesInvoiceType" AS ENUM (
    'none',
    'general',
    'special'
);


--
-- Name: SalesOrderStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SalesOrderStatus" AS ENUM (
    'pending',
    'completed',
    'cancelled'
);


--
-- Name: SettlementType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."SettlementType" AS ENUM (
    'cash',
    'credit'
);


--
-- Name: StocktakeStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."StocktakeStatus" AS ENUM (
    'draft',
    'confirmed',
    'cancelled'
);


--
-- Name: UnitStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."UnitStatus" AS ENUM (
    'enabled',
    'disabled'
);


--
-- Name: UserStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."UserStatus" AS ENUM (
    'enabled',
    'disabled'
);


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: brands; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.brands (
    id bigint NOT NULL,
    name character varying(50) NOT NULL,
    remark character varying(200),
    creator_id bigint,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL,
    status public."BrandStatus" DEFAULT 'enabled'::public."BrandStatus" NOT NULL
);


--
-- Name: brands_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.brands_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: brands_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.brands_id_seq OWNED BY public.brands.id;


--
-- Name: categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.categories (
    id bigint NOT NULL,
    name character varying(50) NOT NULL,
    parent_id bigint,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL
);


--
-- Name: categories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.categories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: categories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.categories_id_seq OWNED BY public.categories.id;


--
-- Name: customers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.customers (
    id bigint NOT NULL,
    name character varying(100) NOT NULL,
    phone character varying(20),
    remark character varying(200),
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL,
    address character varying(200),
    bank_account character varying(50),
    bank_name character varying(100),
    contact character varying(50),
    email character varying(100),
    tax_no character varying(50),
    wechat character varying(50),
    status public."CustomerStatus" DEFAULT 'enabled'::public."CustomerStatus" NOT NULL
);


--
-- Name: customers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.customers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: customers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.customers_id_seq OWNED BY public.customers.id;


--
-- Name: error_aggregates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.error_aggregates (
    fingerprint character varying(32) NOT NULL,
    name character varying(120) NOT NULL,
    message character varying(500) NOT NULL,
    route character varying(120) NOT NULL,
    count bigint DEFAULT 1 NOT NULL,
    first_seen_at timestamp(3) with time zone NOT NULL,
    last_seen_at timestamp(3) with time zone NOT NULL,
    last_sample jsonb NOT NULL
);


--
-- Name: idempotency_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.idempotency_keys (
    key character varying(64) NOT NULL,
    scope character varying(100) NOT NULL,
    response text,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: inventories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventories (
    id bigint NOT NULL,
    product_id bigint NOT NULL,
    qty numeric(12,2) NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL
);


--
-- Name: inventories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.inventories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: inventories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.inventories_id_seq OWNED BY public.inventories.id;


--
-- Name: inventory_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventory_records (
    id bigint NOT NULL,
    product_id bigint NOT NULL,
    change_qty numeric(12,2) NOT NULL,
    after_qty numeric(12,2) NOT NULL,
    biz_type character varying(20) NOT NULL,
    biz_id bigint,
    operator_id bigint,
    remark character varying(200),
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: inventory_records_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.inventory_records_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: inventory_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.inventory_records_id_seq OWNED BY public.inventory_records.id;


--
-- Name: login_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.login_attempts (
    key character varying(64) NOT NULL,
    count integer DEFAULT 0 NOT NULL,
    window_start timestamp(3) with time zone NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL
);


--
-- Name: opening_debts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.opening_debts (
    id bigint NOT NULL,
    debt_no character varying(32) NOT NULL,
    customer_id bigint NOT NULL,
    status public."OpeningDebtStatus" DEFAULT 'completed'::public."OpeningDebtStatus" NOT NULL,
    amount numeric(12,2) NOT NULL,
    debt_date date NOT NULL,
    cancel_reason character varying(200),
    cancelled_by bigint,
    cancelled_at timestamp(3) with time zone,
    remark character varying(200),
    creator_id bigint NOT NULL,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL,
    CONSTRAINT opening_debts_amount_positive CHECK ((amount > (0)::numeric))
);


--
-- Name: opening_debts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.opening_debts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: opening_debts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.opening_debts_id_seq OWNED BY public.opening_debts.id;


--
-- Name: operation_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.operation_logs (
    id bigint NOT NULL,
    user_id bigint,
    username character varying(50) NOT NULL,
    module character varying(30) NOT NULL,
    action character varying(50) NOT NULL,
    target_id bigint,
    target_desc character varying(200),
    detail jsonb,
    ip character varying(50),
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: operation_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.operation_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: operation_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.operation_logs_id_seq OWNED BY public.operation_logs.id;


--
-- Name: order_no_counters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_no_counters (
    scope character varying(10) NOT NULL,
    day date NOT NULL,
    seq integer DEFAULT 0 NOT NULL
);


--
-- Name: payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payments (
    id bigint NOT NULL,
    payment_no character varying(32) NOT NULL,
    customer_id bigint NOT NULL,
    status public."PaymentStatus" DEFAULT 'completed'::public."PaymentStatus" NOT NULL,
    amount numeric(12,2) NOT NULL,
    payment_date date NOT NULL,
    method character varying(50),
    cancel_reason character varying(200),
    cancelled_by bigint,
    cancelled_at timestamp(3) with time zone,
    remark character varying(200),
    creator_id bigint NOT NULL,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL,
    write_off_amount numeric(12,2) DEFAULT 0 NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    CONSTRAINT payments_write_off_non_negative CHECK ((write_off_amount >= (0)::numeric))
);


--
-- Name: payments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payments_id_seq OWNED BY public.payments.id;


--
-- Name: product_price_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.product_price_history (
    id bigint NOT NULL,
    product_id bigint NOT NULL,
    target public."PriceTarget" NOT NULL,
    from_price numeric(12,2),
    to_price numeric(12,2) NOT NULL,
    username character varying(50),
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: product_price_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.product_price_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: product_price_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.product_price_history_id_seq OWNED BY public.product_price_history.id;


--
-- Name: products; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.products (
    id bigint NOT NULL,
    code character varying(32) NOT NULL,
    name character varying(100) NOT NULL,
    aliases character varying(500),
    search_text text NOT NULL,
    category_id bigint,
    brand_id bigint,
    spec character varying(50),
    unit_id bigint NOT NULL,
    sale_price numeric(12,2) NOT NULL,
    min_stock numeric(12,2),
    max_stock numeric(12,2),
    status public."ProductStatus" DEFAULT 'enabled'::public."ProductStatus" NOT NULL,
    remark character varying(500),
    creator_id bigint,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL,
    purchase_price numeric(12,2)
);


--
-- Name: products_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.products_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: products_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.products_id_seq OWNED BY public.products.id;


--
-- Name: purchase_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_items (
    id bigint NOT NULL,
    purchase_id bigint NOT NULL,
    product_id bigint NOT NULL,
    product_name character varying(200) NOT NULL,
    product_code character varying(32),
    brand_name character varying(50),
    spec character varying(50),
    unit_name character varying(20),
    qty numeric(12,2) NOT NULL,
    unit_price numeric(12,2) NOT NULL,
    amount numeric(12,2) NOT NULL,
    CONSTRAINT purchase_items_amounts_non_negative CHECK (((unit_price >= (0)::numeric) AND (amount >= (0)::numeric))),
    CONSTRAINT purchase_items_qty_positive CHECK ((qty > (0)::numeric))
);


--
-- Name: purchase_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.purchase_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: purchase_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.purchase_items_id_seq OWNED BY public.purchase_items.id;


--
-- Name: purchase_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.purchase_orders (
    id bigint NOT NULL,
    order_no character varying(32) NOT NULL,
    supplier_name character varying(100),
    status public."PurchaseStatus" DEFAULT 'completed'::public."PurchaseStatus" NOT NULL,
    total_amount numeric(12,2) NOT NULL,
    purchase_date date NOT NULL,
    cancel_reason character varying(200),
    cancelled_by bigint,
    cancelled_at timestamp(3) with time zone,
    remark character varying(500),
    creator_id bigint NOT NULL,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    CONSTRAINT purchase_orders_amount_non_negative CHECK ((total_amount >= (0)::numeric))
);


--
-- Name: purchase_orders_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.purchase_orders_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: purchase_orders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.purchase_orders_id_seq OWNED BY public.purchase_orders.id;


--
-- Name: roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.roles (
    id bigint NOT NULL,
    name character varying(50) NOT NULL,
    permissions jsonb NOT NULL,
    remark character varying(200),
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL
);


--
-- Name: roles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.roles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: roles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.roles_id_seq OWNED BY public.roles.id;


--
-- Name: sale_holds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sale_holds (
    id bigint NOT NULL,
    name character varying(60) NOT NULL,
    payload text NOT NULL,
    item_count integer NOT NULL,
    amount_text character varying(20) NOT NULL,
    creator_id bigint NOT NULL,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL
);


--
-- Name: sale_holds_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sale_holds_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sale_holds_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sale_holds_id_seq OWNED BY public.sale_holds.id;


--
-- Name: sale_return_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sale_return_items (
    id bigint NOT NULL,
    return_order_id bigint NOT NULL,
    product_id bigint,
    qty numeric(12,2) NOT NULL,
    unit_price numeric(12,2) NOT NULL,
    amount numeric(12,2) NOT NULL,
    tax_amount numeric(12,2) DEFAULT 0 NOT NULL,
    tax_rate numeric(5,2) DEFAULT 0 NOT NULL,
    brand_name character varying(50),
    product_code character varying(32),
    product_name character varying(200),
    spec character varying(50),
    unit_name character varying(20),
    search_text text,
    discount_rate numeric(5,2) DEFAULT 100 NOT NULL,
    remark character varying(200),
    CONSTRAINT sale_return_items_amounts_non_negative CHECK (((unit_price >= (0)::numeric) AND (amount >= (0)::numeric) AND (tax_amount >= (0)::numeric))),
    CONSTRAINT sale_return_items_qty_positive CHECK ((qty > (0)::numeric)),
    CONSTRAINT sale_return_items_rates_in_range CHECK (((tax_rate >= (0)::numeric) AND (tax_rate <= (100)::numeric) AND (discount_rate >= (0)::numeric) AND (discount_rate <= (100)::numeric)))
);


--
-- Name: sale_return_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sale_return_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sale_return_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sale_return_items_id_seq OWNED BY public.sale_return_items.id;


--
-- Name: sale_return_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sale_return_orders (
    id bigint NOT NULL,
    return_no character varying(32) NOT NULL,
    sales_order_id bigint,
    customer_id bigint,
    status public."SaleReturnStatus" DEFAULT 'completed'::public."SaleReturnStatus" NOT NULL,
    return_amount numeric(12,2) NOT NULL,
    cancel_reason character varying(200),
    cancelled_by bigint,
    cancelled_at timestamp(3) with time zone,
    remark character varying(500),
    operator_id bigint NOT NULL,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL,
    printed boolean DEFAULT false NOT NULL,
    return_date date NOT NULL,
    settlement public."SettlementType" DEFAULT 'cash'::public."SettlementType" NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    CONSTRAINT sale_return_orders_amount_non_negative CHECK ((return_amount >= (0)::numeric))
);


--
-- Name: sale_return_orders_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sale_return_orders_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sale_return_orders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sale_return_orders_id_seq OWNED BY public.sale_return_orders.id;


--
-- Name: sales_order_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sales_order_items (
    id bigint NOT NULL,
    sales_order_id bigint NOT NULL,
    product_id bigint,
    qty numeric(12,2) NOT NULL,
    unit_price numeric(12,2) NOT NULL,
    discount_rate numeric(5,2) DEFAULT 100 NOT NULL,
    amount numeric(12,2) NOT NULL,
    remark character varying(200),
    product_name character varying(200),
    unit_name character varying(20),
    list_price numeric(12,2),
    tax_amount numeric(12,2) DEFAULT 0 NOT NULL,
    tax_rate numeric(5,2) DEFAULT 0 NOT NULL,
    brand_name character varying(50),
    product_code character varying(32),
    spec character varying(50),
    search_text text,
    CONSTRAINT sales_order_items_amounts_non_negative CHECK (((unit_price >= (0)::numeric) AND (amount >= (0)::numeric) AND (tax_amount >= (0)::numeric))),
    CONSTRAINT sales_order_items_qty_positive CHECK ((qty > (0)::numeric)),
    CONSTRAINT sales_order_items_rates_in_range CHECK (((tax_rate >= (0)::numeric) AND (tax_rate <= (100)::numeric) AND (discount_rate >= (0)::numeric) AND (discount_rate <= (100)::numeric)))
);


--
-- Name: sales_order_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sales_order_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sales_order_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sales_order_items_id_seq OWNED BY public.sales_order_items.id;


--
-- Name: sales_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sales_orders (
    id bigint NOT NULL,
    order_no character varying(32) NOT NULL,
    customer_id bigint,
    status public."SalesOrderStatus" DEFAULT 'completed'::public."SalesOrderStatus" NOT NULL,
    total_amount numeric(12,2) NOT NULL,
    sale_date date NOT NULL,
    completed_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP,
    cancel_reason character varying(200),
    cancelled_by bigint,
    cancelled_at timestamp(3) with time zone,
    remark character varying(500),
    creator_id bigint NOT NULL,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL,
    discount_amount numeric(12,2) DEFAULT 0 NOT NULL,
    tax_total numeric(12,2) DEFAULT 0 NOT NULL,
    invoice_date date,
    invoice_no character varying(20),
    invoice_type public."SalesInvoiceType" DEFAULT 'none'::public."SalesInvoiceType" NOT NULL,
    printed boolean DEFAULT false NOT NULL,
    settlement public."SettlementType" DEFAULT 'cash'::public."SettlementType" NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    CONSTRAINT sales_orders_amounts_non_negative CHECK (((total_amount >= (0)::numeric) AND (tax_total >= (0)::numeric) AND (discount_amount >= (0)::numeric)))
);


--
-- Name: sales_orders_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sales_orders_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sales_orders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sales_orders_id_seq OWNED BY public.sales_orders.id;


--
-- Name: stocktaking_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stocktaking_items (
    id bigint NOT NULL,
    stocktake_id bigint NOT NULL,
    product_id bigint NOT NULL,
    book_qty numeric(12,2) NOT NULL,
    actual_qty numeric(12,2),
    diff_qty numeric(12,2),
    CONSTRAINT stocktaking_items_actual_qty_non_negative CHECK (((actual_qty IS NULL) OR (actual_qty >= (0)::numeric)))
);


--
-- Name: stocktaking_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stocktaking_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stocktaking_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stocktaking_items_id_seq OWNED BY public.stocktaking_items.id;


--
-- Name: stocktakings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stocktakings (
    id bigint NOT NULL,
    stocktake_no character varying(32) NOT NULL,
    status public."StocktakeStatus" DEFAULT 'draft'::public."StocktakeStatus" NOT NULL,
    confirmed_by bigint,
    confirmed_at timestamp(3) with time zone,
    remark character varying(500),
    operator_id bigint NOT NULL,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL
);


--
-- Name: stocktakings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stocktakings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stocktakings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stocktakings_id_seq OWNED BY public.stocktakings.id;


--
-- Name: units; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.units (
    id bigint NOT NULL,
    name character varying(20) NOT NULL,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL,
    status public."UnitStatus" DEFAULT 'enabled'::public."UnitStatus" NOT NULL
);


--
-- Name: units_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.units_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: units_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.units_id_seq OWNED BY public.units.id;


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id bigint NOT NULL,
    username character varying(50) NOT NULL,
    password_hash character varying(100) NOT NULL,
    name character varying(50) NOT NULL,
    role_id bigint NOT NULL,
    status public."UserStatus" DEFAULT 'enabled'::public."UserStatus" NOT NULL,
    last_login_at timestamp(3) with time zone,
    remark character varying(200),
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL,
    must_change_password boolean DEFAULT false NOT NULL,
    token_version integer DEFAULT 0 NOT NULL
);


--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;


--
-- Name: brands id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brands ALTER COLUMN id SET DEFAULT nextval('public.brands_id_seq'::regclass);


--
-- Name: categories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories ALTER COLUMN id SET DEFAULT nextval('public.categories_id_seq'::regclass);


--
-- Name: customers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers ALTER COLUMN id SET DEFAULT nextval('public.customers_id_seq'::regclass);


--
-- Name: inventories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventories ALTER COLUMN id SET DEFAULT nextval('public.inventories_id_seq'::regclass);


--
-- Name: inventory_records id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_records ALTER COLUMN id SET DEFAULT nextval('public.inventory_records_id_seq'::regclass);


--
-- Name: opening_debts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.opening_debts ALTER COLUMN id SET DEFAULT nextval('public.opening_debts_id_seq'::regclass);


--
-- Name: operation_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.operation_logs ALTER COLUMN id SET DEFAULT nextval('public.operation_logs_id_seq'::regclass);


--
-- Name: payments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments ALTER COLUMN id SET DEFAULT nextval('public.payments_id_seq'::regclass);


--
-- Name: product_price_history id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_price_history ALTER COLUMN id SET DEFAULT nextval('public.product_price_history_id_seq'::regclass);


--
-- Name: products id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products ALTER COLUMN id SET DEFAULT nextval('public.products_id_seq'::regclass);


--
-- Name: purchase_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_items ALTER COLUMN id SET DEFAULT nextval('public.purchase_items_id_seq'::regclass);


--
-- Name: purchase_orders id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders ALTER COLUMN id SET DEFAULT nextval('public.purchase_orders_id_seq'::regclass);


--
-- Name: roles id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles ALTER COLUMN id SET DEFAULT nextval('public.roles_id_seq'::regclass);


--
-- Name: sale_holds id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_holds ALTER COLUMN id SET DEFAULT nextval('public.sale_holds_id_seq'::regclass);


--
-- Name: sale_return_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_items ALTER COLUMN id SET DEFAULT nextval('public.sale_return_items_id_seq'::regclass);


--
-- Name: sale_return_orders id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_orders ALTER COLUMN id SET DEFAULT nextval('public.sale_return_orders_id_seq'::regclass);


--
-- Name: sales_order_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_items ALTER COLUMN id SET DEFAULT nextval('public.sales_order_items_id_seq'::regclass);


--
-- Name: sales_orders id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_orders ALTER COLUMN id SET DEFAULT nextval('public.sales_orders_id_seq'::regclass);


--
-- Name: stocktaking_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktaking_items ALTER COLUMN id SET DEFAULT nextval('public.stocktaking_items_id_seq'::regclass);


--
-- Name: stocktakings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktakings ALTER COLUMN id SET DEFAULT nextval('public.stocktakings_id_seq'::regclass);


--
-- Name: units id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.units ALTER COLUMN id SET DEFAULT nextval('public.units_id_seq'::regclass);


--
-- Name: users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);


--
-- Name: brands brands_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brands
    ADD CONSTRAINT brands_pkey PRIMARY KEY (id);


--
-- Name: categories categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_pkey PRIMARY KEY (id);


--
-- Name: customers customers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_pkey PRIMARY KEY (id);


--
-- Name: error_aggregates error_aggregates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.error_aggregates
    ADD CONSTRAINT error_aggregates_pkey PRIMARY KEY (fingerprint);


--
-- Name: idempotency_keys idempotency_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_pkey PRIMARY KEY (scope, key);


--
-- Name: inventories inventories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventories
    ADD CONSTRAINT inventories_pkey PRIMARY KEY (id);


--
-- Name: inventory_records inventory_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_records
    ADD CONSTRAINT inventory_records_pkey PRIMARY KEY (id);


--
-- Name: login_attempts login_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.login_attempts
    ADD CONSTRAINT login_attempts_pkey PRIMARY KEY (key);


--
-- Name: opening_debts opening_debts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.opening_debts
    ADD CONSTRAINT opening_debts_pkey PRIMARY KEY (id);


--
-- Name: operation_logs operation_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.operation_logs
    ADD CONSTRAINT operation_logs_pkey PRIMARY KEY (id);


--
-- Name: order_no_counters order_no_counters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_no_counters
    ADD CONSTRAINT order_no_counters_pkey PRIMARY KEY (scope, day);


--
-- Name: payments payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);


--
-- Name: product_price_history product_price_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_price_history
    ADD CONSTRAINT product_price_history_pkey PRIMARY KEY (id);


--
-- Name: products products_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_pkey PRIMARY KEY (id);


--
-- Name: purchase_items purchase_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_items
    ADD CONSTRAINT purchase_items_pkey PRIMARY KEY (id);


--
-- Name: purchase_orders purchase_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_pkey PRIMARY KEY (id);


--
-- Name: roles roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);


--
-- Name: sale_holds sale_holds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_holds
    ADD CONSTRAINT sale_holds_pkey PRIMARY KEY (id);


--
-- Name: sale_return_items sale_return_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_items
    ADD CONSTRAINT sale_return_items_pkey PRIMARY KEY (id);


--
-- Name: sale_return_orders sale_return_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_orders
    ADD CONSTRAINT sale_return_orders_pkey PRIMARY KEY (id);


--
-- Name: sales_order_items sales_order_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_items
    ADD CONSTRAINT sales_order_items_pkey PRIMARY KEY (id);


--
-- Name: sales_orders sales_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_orders
    ADD CONSTRAINT sales_orders_pkey PRIMARY KEY (id);


--
-- Name: stocktaking_items stocktaking_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktaking_items
    ADD CONSTRAINT stocktaking_items_pkey PRIMARY KEY (id);


--
-- Name: stocktakings stocktakings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktakings
    ADD CONSTRAINT stocktakings_pkey PRIMARY KEY (id);


--
-- Name: units units_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.units
    ADD CONSTRAINT units_pkey PRIMARY KEY (id);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: brands_creator_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX brands_creator_id_idx ON public.brands USING btree (creator_id);


--
-- Name: brands_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX brands_name_key ON public.brands USING btree (name);


--
-- Name: brands_name_lower_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX brands_name_lower_key ON public.brands USING btree (lower((name)::text));


--
-- Name: categories_name_parent_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX categories_name_parent_key ON public.categories USING btree (name, parent_id) WHERE (parent_id IS NOT NULL);


--
-- Name: categories_name_parent_lower_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX categories_name_parent_lower_key ON public.categories USING btree (lower((name)::text), parent_id) WHERE (parent_id IS NOT NULL);


--
-- Name: categories_name_root_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX categories_name_root_key ON public.categories USING btree (name) WHERE (parent_id IS NULL);


--
-- Name: categories_name_root_lower_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX categories_name_root_lower_key ON public.categories USING btree (lower((name)::text)) WHERE (parent_id IS NULL);


--
-- Name: categories_parent_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX categories_parent_id_idx ON public.categories USING btree (parent_id);


--
-- Name: customers_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX customers_name_key ON public.customers USING btree (name);


--
-- Name: error_aggregates_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX error_aggregates_count_idx ON public.error_aggregates USING btree (count DESC);


--
-- Name: error_aggregates_last_seen_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX error_aggregates_last_seen_at_idx ON public.error_aggregates USING btree (last_seen_at DESC);


--
-- Name: idempotency_keys_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idempotency_keys_created_at_idx ON public.idempotency_keys USING btree (created_at);


--
-- Name: inventories_product_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventories_product_id_key ON public.inventories USING btree (product_id);


--
-- Name: inventory_records_product_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_records_product_id_created_at_idx ON public.inventory_records USING btree (product_id, created_at);


--
-- Name: login_attempts_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX login_attempts_updated_at_idx ON public.login_attempts USING btree (updated_at);


--
-- Name: opening_debts_customer_id_debt_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX opening_debts_customer_id_debt_date_idx ON public.opening_debts USING btree (customer_id, debt_date);


--
-- Name: opening_debts_debt_no_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX opening_debts_debt_no_key ON public.opening_debts USING btree (debt_no);


--
-- Name: operation_logs_module_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX operation_logs_module_created_at_idx ON public.operation_logs USING btree (module, created_at);


--
-- Name: operation_logs_user_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX operation_logs_user_id_created_at_idx ON public.operation_logs USING btree (user_id, created_at);


--
-- Name: payments_customer_id_payment_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_customer_id_payment_date_idx ON public.payments USING btree (customer_id, payment_date);


--
-- Name: payments_payment_no_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payments_payment_no_key ON public.payments USING btree (payment_no);


--
-- Name: product_price_history_product_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX product_price_history_product_id_created_at_idx ON public.product_price_history USING btree (product_id, created_at DESC);


--
-- Name: products_brand_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_brand_id_idx ON public.products USING btree (brand_id);


--
-- Name: products_category_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_category_id_idx ON public.products USING btree (category_id);


--
-- Name: products_code_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX products_code_key ON public.products USING btree (code);


--
-- Name: products_creator_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_creator_id_idx ON public.products USING btree (creator_id);


--
-- Name: products_search_text_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_search_text_trgm_idx ON public.products USING gin (search_text public.gin_trgm_ops);


--
-- Name: products_unit_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX products_unit_id_idx ON public.products USING btree (unit_id);


--
-- Name: purchase_items_product_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX purchase_items_product_id_idx ON public.purchase_items USING btree (product_id);


--
-- Name: purchase_items_purchase_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX purchase_items_purchase_id_idx ON public.purchase_items USING btree (purchase_id);


--
-- Name: purchase_orders_order_no_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX purchase_orders_order_no_key ON public.purchase_orders USING btree (order_no);


--
-- Name: purchase_orders_status_purchase_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX purchase_orders_status_purchase_date_idx ON public.purchase_orders USING btree (status, purchase_date);


--
-- Name: roles_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX roles_name_key ON public.roles USING btree (name);


--
-- Name: sale_return_items_product_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_return_items_product_id_idx ON public.sale_return_items USING btree (product_id);


--
-- Name: sale_return_items_return_order_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_return_items_return_order_id_idx ON public.sale_return_items USING btree (return_order_id);


--
-- Name: sale_return_items_search_text_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_return_items_search_text_trgm_idx ON public.sale_return_items USING gin (search_text public.gin_trgm_ops);


--
-- Name: sale_return_orders_customer_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_return_orders_customer_id_idx ON public.sale_return_orders USING btree (customer_id);


--
-- Name: sale_return_orders_return_no_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sale_return_orders_return_no_key ON public.sale_return_orders USING btree (return_no);


--
-- Name: sale_return_orders_sales_order_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_return_orders_sales_order_id_idx ON public.sale_return_orders USING btree (sales_order_id);


--
-- Name: sale_return_orders_status_return_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_return_orders_status_return_date_idx ON public.sale_return_orders USING btree (status, return_date);


--
-- Name: sales_order_items_product_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_order_items_product_id_idx ON public.sales_order_items USING btree (product_id);


--
-- Name: sales_order_items_sales_order_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_order_items_sales_order_id_idx ON public.sales_order_items USING btree (sales_order_id);


--
-- Name: sales_order_items_search_text_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_order_items_search_text_trgm_idx ON public.sales_order_items USING gin (search_text public.gin_trgm_ops);


--
-- Name: sales_orders_creator_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_orders_creator_id_idx ON public.sales_orders USING btree (creator_id);


--
-- Name: sales_orders_customer_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_orders_customer_id_idx ON public.sales_orders USING btree (customer_id);


--
-- Name: sales_orders_order_no_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sales_orders_order_no_key ON public.sales_orders USING btree (order_no);


--
-- Name: sales_orders_status_sale_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_orders_status_sale_date_idx ON public.sales_orders USING btree (status, sale_date);


--
-- Name: stocktaking_items_product_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stocktaking_items_product_id_idx ON public.stocktaking_items USING btree (product_id);


--
-- Name: stocktaking_items_stocktake_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stocktaking_items_stocktake_id_idx ON public.stocktaking_items USING btree (stocktake_id);


--
-- Name: stocktakings_one_draft; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX stocktakings_one_draft ON public.stocktakings USING btree ((true)) WHERE (status = 'draft'::public."StocktakeStatus");


--
-- Name: stocktakings_stocktake_no_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX stocktakings_stocktake_no_key ON public.stocktakings USING btree (stocktake_no);


--
-- Name: units_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX units_name_key ON public.units USING btree (name);


--
-- Name: units_name_lower_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX units_name_lower_key ON public.units USING btree (lower((name)::text));


--
-- Name: users_role_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_role_id_idx ON public.users USING btree (role_id);


--
-- Name: users_username_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_username_key ON public.users USING btree (username);


--
-- Name: brands brands_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.brands
    ADD CONSTRAINT brands_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: categories categories_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.categories(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: inventories inventories_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventories
    ADD CONSTRAINT inventories_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: inventory_records inventory_records_operator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_records
    ADD CONSTRAINT inventory_records_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: inventory_records inventory_records_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_records
    ADD CONSTRAINT inventory_records_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: opening_debts opening_debts_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.opening_debts
    ADD CONSTRAINT opening_debts_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: opening_debts opening_debts_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.opening_debts
    ADD CONSTRAINT opening_debts_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: payments payments_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: payments payments_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: product_price_history product_price_history_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.product_price_history
    ADD CONSTRAINT product_price_history_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: products products_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.brands(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: products products_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.categories(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: products products_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: products products_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.products
    ADD CONSTRAINT products_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES public.units(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: purchase_items purchase_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_items
    ADD CONSTRAINT purchase_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: purchase_items purchase_items_purchase_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_items
    ADD CONSTRAINT purchase_items_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES public.purchase_orders(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: purchase_orders purchase_orders_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: sale_holds sale_holds_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_holds
    ADD CONSTRAINT sale_holds_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: sale_return_items sale_return_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_items
    ADD CONSTRAINT sale_return_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: sale_return_items sale_return_items_return_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_items
    ADD CONSTRAINT sale_return_items_return_order_id_fkey FOREIGN KEY (return_order_id) REFERENCES public.sale_return_orders(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: sale_return_orders sale_return_orders_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_orders
    ADD CONSTRAINT sale_return_orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: sale_return_orders sale_return_orders_operator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_orders
    ADD CONSTRAINT sale_return_orders_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: sale_return_orders sale_return_orders_sales_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_orders
    ADD CONSTRAINT sale_return_orders_sales_order_id_fkey FOREIGN KEY (sales_order_id) REFERENCES public.sales_orders(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: sales_order_items sales_order_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_items
    ADD CONSTRAINT sales_order_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: sales_order_items sales_order_items_sales_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_items
    ADD CONSTRAINT sales_order_items_sales_order_id_fkey FOREIGN KEY (sales_order_id) REFERENCES public.sales_orders(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: sales_orders sales_orders_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_orders
    ADD CONSTRAINT sales_orders_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: sales_orders sales_orders_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_orders
    ADD CONSTRAINT sales_orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: stocktaking_items stocktaking_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktaking_items
    ADD CONSTRAINT stocktaking_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: stocktaking_items stocktaking_items_stocktake_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktaking_items
    ADD CONSTRAINT stocktaking_items_stocktake_id_fkey FOREIGN KEY (stocktake_id) REFERENCES public.stocktakings(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: stocktakings stocktakings_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktakings
    ADD CONSTRAINT stocktakings_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: stocktakings stocktakings_operator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktakings
    ADD CONSTRAINT stocktakings_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: users users_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- ---------------------------------------------------------------------------
-- 三、属主与权限
--
-- 兑现 REQUIREMENTS 第 6 节 B4 的「应用层 + 数据库权限双重保证」。三个前提：
--   ① butler 是 superuser —— 无条件绕过一切 ACL，只 REVOKE 是假动作
--   ② 表属主同样绕过 ACL —— 只要应用账号还是属主就仍能 DELETE
--   ③ 故唯一有效形态：应用用「非属主普通角色」butler_app 连接，属主留给 butler_migrate
-- 只增表（operation_logs / inventory_records）的属主必须转给 butler_migrate。
-- ---------------------------------------------------------------------------
ALTER TABLE operation_logs OWNER TO butler_migrate;
ALTER TABLE inventory_records OWNER TO butler_migrate;
ALTER TABLE login_attempts OWNER TO butler_migrate;
ALTER TABLE idempotency_keys OWNER TO butler_migrate;
ALTER TABLE error_aggregates OWNER TO butler_migrate;
ALTER TABLE order_no_counters OWNER TO butler_migrate;

-- PUBLIC 一律撤销（PG 默认本就不给，此处显式化防历史遗留）
REVOKE ALL ON TABLE operation_logs FROM PUBLIC;
REVOKE ALL ON TABLE inventory_records FROM PUBLIC;

-- 应用账号：schema 可用 + 只增表仅 SELECT/INSERT
GRANT USAGE ON SCHEMA public TO butler_app;
GRANT SELECT, INSERT ON TABLE operation_logs TO butler_app;
GRANT SELECT, INSERT ON TABLE inventory_records TO butler_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE operation_logs FROM butler_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE inventory_records FROM butler_app;

-- 其余业务表需要完整 DML（改单/冲正/作废都靠 UPDATE）
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO butler_app;
-- 上面这条会把只增表的权限又放大 —— 所以必须**在它之后**重新收紧（顺序不可换）
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE operation_logs FROM butler_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE inventory_records FROM butler_app;

-- 序列（bigserial 自增）：INSERT 需要 USAGE
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO butler_app;

-- 迁移账号：全量（含 DDL 所需的属主身份）
GRANT USAGE, CREATE ON SCHEMA public TO butler_migrate;
GRANT ALL ON ALL TABLES IN SCHEMA public TO butler_migrate;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO butler_migrate;

-- 未来新建的表/序列：默认权限（否则下个迁移建的表 butler_app 读不到）
ALTER DEFAULT PRIVILEGES FOR ROLE butler_migrate IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO butler_app;
ALTER DEFAULT PRIVILEGES FOR ROLE butler_migrate IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO butler_app;

-- ---------------------------------------------------------------------------
-- 四、数据回填（全新空库上均为 no-op；保留是为了覆盖"先有数据后有迁移"的场景）
-- ---------------------------------------------------------------------------

-- 4.1 单号计数器播种：按存量「前缀 + 日期」取最大序号，避免新计数器从 1 开始与历史单号撞车。
--     取号语句（应用侧 nextOrderNo，见服务层）：
--       INSERT INTO order_no_counters (scope, day, seq) VALUES ($1, $2::date, 1)
--       ON CONFLICT (scope, day) DO UPDATE SET seq = order_no_counters.seq + 1
--       RETURNING seq;
--     取号在业务事务之外（autocommit），允许跳号 —— 放进事务会把同一天开单串行化近 20 倍。
INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(order_no, 2), to_date(substring(order_no from 3 for 8), 'YYYYMMDD'), max(substring(order_no from 12)::int)
FROM sales_orders WHERE order_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(return_no, 2), to_date(substring(return_no from 3 for 8), 'YYYYMMDD'), max(substring(return_no from 12)::int)
FROM sale_return_orders WHERE return_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(order_no, 2), to_date(substring(order_no from 3 for 8), 'YYYYMMDD'), max(substring(order_no from 12)::int)
FROM purchase_orders WHERE order_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(payment_no, 2), to_date(substring(payment_no from 3 for 8), 'YYYYMMDD'), max(substring(payment_no from 12)::int)
FROM payments WHERE payment_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(debt_no, 2), to_date(substring(debt_no from 3 for 8), 'YYYYMMDD'), max(substring(debt_no from 12)::int)
FROM opening_debts WHERE debt_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

INSERT INTO "order_no_counters" ("scope", "day", "seq")
SELECT left(stocktake_no, 2), to_date(substring(stocktake_no from 3 for 8), 'YYYYMMDD'), max(substring(stocktake_no from 12)::int)
FROM stocktakings WHERE stocktake_no ~ '^[A-Z]{2}[0-9]{8}-[0-9]{4}$'
GROUP BY 1, 2
ON CONFLICT ("scope", "day") DO UPDATE SET seq = GREATEST("order_no_counters".seq, EXCLUDED.seq);

-- 4.2 库存流水多态引用回填（biz_id 的语义见 inventory 服务）；
--     两条 UPDATE 都带谓词故幂等，空库上影响 0 行。
UPDATE inventory_records r
SET biz_id = i.stocktake_id
FROM stocktaking_items i
WHERE r.biz_type = 'stocktake'
  AND r.biz_id = i.id
  AND NOT EXISTS (SELECT 1 FROM stocktakings s WHERE s.id = r.biz_id);

UPDATE inventory_records SET biz_type = 'reverse_sale'
WHERE biz_type = 'reverse' AND (remark LIKE '%销售单%' OR remark = '单据修改冲正重出');
UPDATE inventory_records SET biz_type = 'reverse_purchase'
WHERE biz_type = 'reverse' AND remark LIKE '%进货单%';
UPDATE inventory_records SET biz_type = 'reverse_return'
WHERE biz_type = 'reverse' AND remark LIKE '%退货%';

-- 4.3 业务日志 module 取值归一（历史 partner → customer，见坑 126）
UPDATE operation_logs SET module = 'customer' WHERE module = 'partner';

-- 4.4 建库自检：只打印，不阻断（真正的验收判据是"空库 deploy 后与 dev 库对象 diff 为空"）
DO $$
DECLARE
  n_tables int;
  n_check int;
  n_partial int;
  n_trgm int;
BEGIN
  SELECT count(*) INTO n_tables FROM information_schema.tables
   WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
  SELECT count(*) INTO n_check FROM pg_constraint c
   JOIN pg_namespace ns ON ns.oid = c.connamespace
   WHERE ns.nspname = 'public' AND c.contype = 'c';
  SELECT count(*) INTO n_partial FROM pg_index i
   JOIN pg_class t ON t.oid = i.indrelid
   JOIN pg_namespace ns ON ns.oid = t.relnamespace
   WHERE ns.nspname = 'public' AND i.indexprs IS NOT NULL;
  -- trgm 索引是 opclass 差异（不是表达式索引），必须看 indexdef
  SELECT count(*) INTO n_trgm FROM pg_indexes
   WHERE schemaname = 'public' AND indexdef LIKE '%gin_trgm_ops%';
  RAISE NOTICE '建库自检：表=% CHECK=% 表达式索引=% trgm 索引=%', n_tables, n_check, n_partial, n_trgm;
END $$;
