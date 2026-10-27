-- ===========================================================================
-- 库存与盘点（inventory）
-- ===========================================================================
--
-- 域 inventory —— 对应 prisma/schema 下的域文件，实体一一对应。
--
-- 表：inventories / inventory_records / stocktaking_items / stocktakings
-- 枚举：本域用到的 enum 统一建在 20261028000002_enums（跨域引用，必须先于所有建表）
-- 索引 6 个，CHECK 4 个，外键 7 个
--
-- stocktakings_one_draft 部分唯一索引 = 同时只允许一张 draft 盘点单
-- ===========================================================================

-- Name: inventories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.inventories (
    id bigint NOT NULL,
    product_id bigint NOT NULL,
    qty numeric(12,2) NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL
);


-- Name: inventories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.inventories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: inventories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.inventories_id_seq OWNED BY public.inventories.id;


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


-- Name: inventory_records_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.inventory_records_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: inventory_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.inventory_records_id_seq OWNED BY public.inventory_records.id;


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


-- Name: stocktaking_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stocktaking_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: stocktaking_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stocktaking_items_id_seq OWNED BY public.stocktaking_items.id;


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


-- Name: stocktakings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stocktakings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: stocktakings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stocktakings_id_seq OWNED BY public.stocktakings.id;


-- Name: inventories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventories ALTER COLUMN id SET DEFAULT nextval('public.inventories_id_seq'::regclass);


-- Name: inventory_records id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_records ALTER COLUMN id SET DEFAULT nextval('public.inventory_records_id_seq'::regclass);


-- Name: stocktaking_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktaking_items ALTER COLUMN id SET DEFAULT nextval('public.stocktaking_items_id_seq'::regclass);


-- Name: stocktakings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktakings ALTER COLUMN id SET DEFAULT nextval('public.stocktakings_id_seq'::regclass);


-- Name: inventories inventories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventories
    ADD CONSTRAINT inventories_pkey PRIMARY KEY (id);


-- Name: inventory_records inventory_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_records
    ADD CONSTRAINT inventory_records_pkey PRIMARY KEY (id);


-- Name: stocktaking_items stocktaking_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktaking_items
    ADD CONSTRAINT stocktaking_items_pkey PRIMARY KEY (id);


-- Name: stocktakings stocktakings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktakings
    ADD CONSTRAINT stocktakings_pkey PRIMARY KEY (id);


-- Name: inventories_product_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX inventories_product_id_key ON public.inventories USING btree (product_id);


-- Name: inventory_records_product_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX inventory_records_product_id_created_at_idx ON public.inventory_records USING btree (product_id, created_at);


-- Name: stocktaking_items_product_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stocktaking_items_product_id_idx ON public.stocktaking_items USING btree (product_id);


-- Name: stocktaking_items_stocktake_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX stocktaking_items_stocktake_id_idx ON public.stocktaking_items USING btree (stocktake_id);


-- Name: stocktakings_one_draft; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX stocktakings_one_draft ON public.stocktakings USING btree ((true)) WHERE (status = 'draft'::public."StocktakeStatus");


-- Name: stocktakings_stocktake_no_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX stocktakings_stocktake_no_key ON public.stocktakings USING btree (stocktake_no);


-- Name: inventories inventories_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventories
    ADD CONSTRAINT inventories_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: inventory_records inventory_records_operator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_records
    ADD CONSTRAINT inventory_records_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL;


-- Name: inventory_records inventory_records_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.inventory_records
    ADD CONSTRAINT inventory_records_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: stocktaking_items stocktaking_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktaking_items
    ADD CONSTRAINT stocktaking_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.products(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: stocktaking_items stocktaking_items_stocktake_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktaking_items
    ADD CONSTRAINT stocktaking_items_stocktake_id_fkey FOREIGN KEY (stocktake_id) REFERENCES public.stocktakings(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: stocktakings stocktakings_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktakings
    ADD CONSTRAINT stocktakings_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE SET NULL;


-- Name: stocktakings stocktakings_operator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stocktakings
    ADD CONSTRAINT stocktakings_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;
