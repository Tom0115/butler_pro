-- ===========================================================================
-- 客户（customer）
-- ===========================================================================
--
-- 域 customer —— 对应 prisma/schema 下的域文件，实体一一对应。
--
-- 表：customers
-- 枚举：本域用到的 enum 统一建在 20261028000002_enums（跨域引用，必须先于所有建表）
-- 索引 1 个，CHECK 1 个，外键 0 个
--
-- 销售/收款/期初欠款都指向它
-- ===========================================================================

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


-- Name: customers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.customers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: customers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.customers_id_seq OWNED BY public.customers.id;


-- Name: customers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers ALTER COLUMN id SET DEFAULT nextval('public.customers_id_seq'::regclass);


-- Name: customers customers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.customers
    ADD CONSTRAINT customers_pkey PRIMARY KEY (id);


-- Name: customers_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX customers_name_key ON public.customers USING btree (name);
