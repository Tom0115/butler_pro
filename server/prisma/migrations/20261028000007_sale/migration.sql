-- ===========================================================================
-- 销售与退货（sale）
-- ===========================================================================
--
-- 域 sale —— 对应 prisma/schema 下的域文件，实体一一对应。
--
-- 表：sale_holds / sale_return_items / sale_return_orders / sales_order_items / sales_orders
-- 枚举：本域用到的 enum 统一建在 20261028000002_enums（跨域引用，必须先于所有建表）
-- 索引 14 个，CHECK 5 个，外键 10 个
--
-- 本仓最大的域：含税率区间 CHECK 与两张明细表的 trgm 检索索引
-- ===========================================================================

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


-- Name: sale_holds_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sale_holds_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: sale_holds_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sale_holds_id_seq OWNED BY public.sale_holds.id;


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


-- Name: sale_return_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sale_return_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: sale_return_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sale_return_items_id_seq OWNED BY public.sale_return_items.id;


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


-- Name: sale_return_orders_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sale_return_orders_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: sale_return_orders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sale_return_orders_id_seq OWNED BY public.sale_return_orders.id;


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


-- Name: sales_order_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sales_order_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: sales_order_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sales_order_items_id_seq OWNED BY public.sales_order_items.id;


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


-- Name: sales_orders_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sales_orders_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: sales_orders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sales_orders_id_seq OWNED BY public.sales_orders.id;


-- Name: sale_holds id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_holds ALTER COLUMN id SET DEFAULT nextval('public.sale_holds_id_seq'::regclass);


-- Name: sale_return_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_items ALTER COLUMN id SET DEFAULT nextval('public.sale_return_items_id_seq'::regclass);


-- Name: sale_return_orders id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_orders ALTER COLUMN id SET DEFAULT nextval('public.sale_return_orders_id_seq'::regclass);


-- Name: sales_order_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_items ALTER COLUMN id SET DEFAULT nextval('public.sales_order_items_id_seq'::regclass);


-- Name: sales_orders id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_orders ALTER COLUMN id SET DEFAULT nextval('public.sales_orders_id_seq'::regclass);


-- Name: sale_holds sale_holds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_holds
    ADD CONSTRAINT sale_holds_pkey PRIMARY KEY (id);


-- Name: sale_return_items sale_return_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_items
    ADD CONSTRAINT sale_return_items_pkey PRIMARY KEY (id);


-- Name: sale_return_orders sale_return_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_orders
    ADD CONSTRAINT sale_return_orders_pkey PRIMARY KEY (id);


-- Name: sales_order_items sales_order_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_items
    ADD CONSTRAINT sales_order_items_pkey PRIMARY KEY (id);


-- Name: sales_orders sales_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_orders
    ADD CONSTRAINT sales_orders_pkey PRIMARY KEY (id);


-- Name: sale_return_items_product_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_return_items_product_id_idx ON public.sale_return_items USING btree (product_id);


-- Name: sale_return_items_return_order_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_return_items_return_order_id_idx ON public.sale_return_items USING btree (return_order_id);


-- Name: sale_return_items_search_text_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_return_items_search_text_trgm_idx ON public.sale_return_items USING gin (search_text public.gin_trgm_ops);


-- Name: sale_return_orders_customer_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_return_orders_customer_id_idx ON public.sale_return_orders USING btree (customer_id);


-- Name: sale_return_orders_return_no_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sale_return_orders_return_no_key ON public.sale_return_orders USING btree (return_no);


-- Name: sale_return_orders_sales_order_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_return_orders_sales_order_id_idx ON public.sale_return_orders USING btree (sales_order_id);


-- Name: sale_return_orders_status_return_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sale_return_orders_status_return_date_idx ON public.sale_return_orders USING btree (status, return_date);


-- Name: sales_order_items_product_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_order_items_product_id_idx ON public.sales_order_items USING btree (product_id);


-- Name: sales_order_items_sales_order_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_order_items_sales_order_id_idx ON public.sales_order_items USING btree (sales_order_id);


-- Name: sales_order_items_search_text_trgm_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_order_items_search_text_trgm_idx ON public.sales_order_items USING gin (search_text public.gin_trgm_ops);


-- Name: sales_orders_creator_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_orders_creator_id_idx ON public.sales_orders USING btree (creator_id);


-- Name: sales_orders_customer_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_orders_customer_id_idx ON public.sales_orders USING btree (customer_id);


-- Name: sales_orders_order_no_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX sales_orders_order_no_key ON public.sales_orders USING btree (order_no);


-- Name: sales_orders_status_sale_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sales_orders_status_sale_date_idx ON public.sales_orders USING btree (status, sale_date);


-- Name: sale_holds sale_holds_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_holds
    ADD CONSTRAINT sale_holds_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: sale_return_items sale_return_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_items
    ADD CONSTRAINT sale_return_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: sale_return_items sale_return_items_return_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_items
    ADD CONSTRAINT sale_return_items_return_order_id_fkey FOREIGN KEY (return_order_id) REFERENCES public.sale_return_orders(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: sale_return_orders sale_return_orders_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_orders
    ADD CONSTRAINT sale_return_orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: sale_return_orders sale_return_orders_operator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_orders
    ADD CONSTRAINT sale_return_orders_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: sale_return_orders sale_return_orders_sales_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sale_return_orders
    ADD CONSTRAINT sale_return_orders_sales_order_id_fkey FOREIGN KEY (sales_order_id) REFERENCES public.sales_orders(id) ON UPDATE CASCADE ON DELETE SET NULL;


-- Name: sales_order_items sales_order_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_items
    ADD CONSTRAINT sales_order_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE SET NULL;


-- Name: sales_order_items sales_order_items_sales_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_order_items
    ADD CONSTRAINT sales_order_items_sales_order_id_fkey FOREIGN KEY (sales_order_id) REFERENCES public.sales_orders(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: sales_orders sales_orders_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_orders
    ADD CONSTRAINT sales_orders_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: sales_orders sales_orders_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sales_orders
    ADD CONSTRAINT sales_orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON UPDATE CASCADE ON DELETE RESTRICT;
