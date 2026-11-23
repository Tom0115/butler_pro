CREATE TABLE "public"."users" (
    "id" BIGSERIAL NOT NULL,
    "username" VARCHAR(50) NOT NULL,
    "password_hash" VARCHAR(100) NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "status" "public"."UserStatus" NOT NULL DEFAULT 'enabled',
    "last_login_at" TIMESTAMPTZ(3),
    "remark" VARCHAR(200),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "token_version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."operation_logs" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT,
    "username" VARCHAR(50) NOT NULL,
    "module" VARCHAR(30) NOT NULL,
    "action" VARCHAR(50) NOT NULL,
    "target_id" BIGINT,
    "target_desc" VARCHAR(200),
    "detail" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operation_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "public"."order_no_counters" (
    "scope" VARCHAR(10) NOT NULL,
    "day" DATE NOT NULL,
    "seq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "order_no_counters_pkey" PRIMARY KEY ("scope","day")
);

CREATE UNIQUE INDEX "users_username_key" ON "public"."users"("username" ASC);

-- [#手写 expr-index] Prisma 无函数索引语法
CREATE UNIQUE INDEX users_username_lower_key ON public.users USING btree (lower((username)::text));

CREATE INDEX "operation_logs_module_created_at_idx" ON "public"."operation_logs"("module" ASC, "created_at" ASC);
CREATE INDEX "operation_logs_user_id_created_at_idx" ON "public"."operation_logs"("user_id" ASC, "created_at" ASC);
