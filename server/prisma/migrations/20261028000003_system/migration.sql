-- ===========================================================================
-- 用户与系统（system）
-- ===========================================================================
--
-- 域 system —— 对应 prisma/schema 下的域文件，实体一一对应。
--
-- 表：error_aggregates / idempotency_keys / login_attempts / operation_logs / order_no_counters / roles / users
-- 枚举：本域用到的 enum 统一建在 20261028000002_enums（跨域引用，必须先于所有建表）
-- 索引 9 个，CHECK 7 个，外键 1 个
--
-- 其他所有域都指向 users(id)，故排在最前
-- ===========================================================================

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


-- Name: idempotency_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.idempotency_keys (
    key character varying(64) NOT NULL,
    scope character varying(100) NOT NULL,
    response text,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    created_at timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


-- Name: login_attempts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.login_attempts (
    key character varying(64) NOT NULL,
    count integer DEFAULT 0 NOT NULL,
    window_start timestamp(3) with time zone NOT NULL,
    updated_at timestamp(3) with time zone NOT NULL
);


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


-- Name: operation_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.operation_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: operation_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.operation_logs_id_seq OWNED BY public.operation_logs.id;


-- Name: order_no_counters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.order_no_counters (
    scope character varying(10) NOT NULL,
    day date NOT NULL,
    seq integer DEFAULT 0 NOT NULL
);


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


-- Name: roles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.roles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: roles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.roles_id_seq OWNED BY public.roles.id;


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


-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.users_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


-- Name: users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;


-- Name: operation_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.operation_logs ALTER COLUMN id SET DEFAULT nextval('public.operation_logs_id_seq'::regclass);


-- Name: roles id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles ALTER COLUMN id SET DEFAULT nextval('public.roles_id_seq'::regclass);


-- Name: users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);


-- Name: error_aggregates error_aggregates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.error_aggregates
    ADD CONSTRAINT error_aggregates_pkey PRIMARY KEY (fingerprint);


-- Name: idempotency_keys idempotency_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_pkey PRIMARY KEY (scope, key);


-- Name: login_attempts login_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.login_attempts
    ADD CONSTRAINT login_attempts_pkey PRIMARY KEY (key);


-- Name: operation_logs operation_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.operation_logs
    ADD CONSTRAINT operation_logs_pkey PRIMARY KEY (id);


-- Name: order_no_counters order_no_counters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.order_no_counters
    ADD CONSTRAINT order_no_counters_pkey PRIMARY KEY (scope, day);


-- Name: roles roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);


-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


-- Name: error_aggregates_count_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX error_aggregates_count_idx ON public.error_aggregates USING btree (count DESC);


-- Name: error_aggregates_last_seen_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX error_aggregates_last_seen_at_idx ON public.error_aggregates USING btree (last_seen_at DESC);


-- Name: idempotency_keys_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idempotency_keys_created_at_idx ON public.idempotency_keys USING btree (created_at);


-- Name: login_attempts_updated_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX login_attempts_updated_at_idx ON public.login_attempts USING btree (updated_at);


-- Name: operation_logs_module_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX operation_logs_module_created_at_idx ON public.operation_logs USING btree (module, created_at);


-- Name: operation_logs_user_id_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX operation_logs_user_id_created_at_idx ON public.operation_logs USING btree (user_id, created_at);


-- Name: roles_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX roles_name_key ON public.roles USING btree (name);


-- Name: users_role_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX users_role_id_idx ON public.users USING btree (role_id);


-- Name: users_username_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX users_username_key ON public.users USING btree (username);


-- Name: users users_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON UPDATE CASCADE ON DELETE RESTRICT;
