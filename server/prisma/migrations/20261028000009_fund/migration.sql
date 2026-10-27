-- ===========================================================================
-- 资金（fund）
-- ===========================================================================
--
-- 域 fund —— 对应 prisma/schema 下的域文件，实体一一对应。
--
-- 表：opening_debts / payments
-- 枚举：本域用到的 enum 统一建在 20261028000002_enums（跨域引用，必须先于所有建表）
-- 索引 4 个，CHECK 2 个，外键 4 个
--
-- 期初欠款金额非负 CHECK、核销金额非负 CHECK
-- ===========================================================================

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


-- Name: opening_debts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.opening_debts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: opening_debts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.opening_debts_id_seq OWNED BY public.opening_debts.id;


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


-- Name: payments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: payments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payments_id_seq OWNED BY public.payments.id;


-- Name: opening_debts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.opening_debts ALTER COLUMN id SET DEFAULT nextval('public.opening_debts_id_seq'::regclass);


-- Name: payments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments ALTER COLUMN id SET DEFAULT nextval('public.payments_id_seq'::regclass);


-- Name: opening_debts opening_debts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.opening_debts
    ADD CONSTRAINT opening_debts_pkey PRIMARY KEY (id);


-- Name: payments payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);


-- Name: opening_debts_customer_id_debt_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX opening_debts_customer_id_debt_date_idx ON public.opening_debts USING btree (customer_id, debt_date);


-- Name: opening_debts_debt_no_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX opening_debts_debt_no_key ON public.opening_debts USING btree (debt_no);


-- Name: payments_customer_id_payment_date_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX payments_customer_id_payment_date_idx ON public.payments USING btree (customer_id, payment_date);


-- Name: payments_payment_no_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX payments_payment_no_key ON public.payments USING btree (payment_no);


-- Name: opening_debts opening_debts_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.opening_debts
    ADD CONSTRAINT opening_debts_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: opening_debts opening_debts_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.opening_debts
    ADD CONSTRAINT opening_debts_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: payments payments_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.users(id) ON UPDATE CASCADE ON DELETE RESTRICT;


-- Name: payments payments_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.customers(id) ON UPDATE CASCADE ON DELETE RESTRICT;
