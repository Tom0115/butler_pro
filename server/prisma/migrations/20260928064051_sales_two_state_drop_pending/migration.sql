-- AlterTable
ALTER TABLE "sales_orders" ALTER COLUMN "status" SET DEFAULT 'completed';

-- 数据修正（两态化，2026-09-28）：存量待出库单转已作废并清零虚记收款。
-- 待出库单从未产生库存/资金流水（D1），取消零副作用；paid 清零使对账③（FIFO 推导）恒等。
-- cancelled_by 留空 = 系统操作（无对应用户）。
UPDATE "sales_orders"
SET "status" = 'cancelled',
    "paid_amount" = 0,
    "payment_status" = 'unpaid',
    "cancel_reason" = '系统简化：待出库单取消',
    "cancelled_at" = now()
WHERE "status" = 'pending';
