-- CreateTable
CREATE TABLE "operation_logs" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT,
    "username" VARCHAR(50) NOT NULL,
    "module" VARCHAR(30) NOT NULL,
    "action" VARCHAR(50) NOT NULL,
    "target_id" BIGINT,
    "target_desc" VARCHAR(200),
    "detail" JSONB,
    "ip" VARCHAR(50),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "operation_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "operation_logs_user_id_created_at_idx" ON "operation_logs"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "operation_logs_module_created_at_idx" ON "operation_logs"("module", "created_at");
