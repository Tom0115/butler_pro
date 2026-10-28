// 退货单 DTO 与 include（2026-10-24 从 sale-return.service 拆出，纯数据件无注入）：
// returnInclude 是 list/detail/markPrinted 共用的查询形状；saleReturnToDto 是
// 单据投影（快照优先、存量空快照回退当前档案值展示兜底，不回填数据）。
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { moneyText, qtyText } from '../../../common/utils/money.js';
import { formatDate, formatDateTime } from '../../../common/utils/date.js';

export const returnInclude = {
  salesOrder: { select: { orderNo: true } },
  customer: { select: { name: true } },
  operator: { select: { name: true } },
  items: {
    include: {
      // 档案回退值（存量空快照行的展示兜底）：快照优先，档案兜底在 saleReturnToDto 解析
      product: {
        select: {
          name: true,
          code: true,
          spec: true,
          brand: { select: { name: true } },
          unit: { select: { name: true } },
        },
      },
    },
    orderBy: { id: 'asc' as const },
  },
} satisfies Prisma.SaleReturnOrderInclude;

export type ReturnRow = Prisma.SaleReturnOrderGetPayload<{ include: typeof returnInclude }>;

export function saleReturnToDto(row: ReturnRow) {
  return {
    id: Number(row.id),
    returnNo: row.returnNo,
    salesOrderId: row.salesOrderId != null ? Number(row.salesOrderId) : null,
    salesOrderNo: row.salesOrder?.orderNo ?? null,
    customerId: row.customerId != null ? Number(row.customerId) : null,
    customerName: row.customer?.name ?? null,
    status: row.status,
    // 结算方式（2026-10-13 资金往来回归）：赊账退货冲减客户往来余额
    settlement: row.settlement,
    returnAmount: moneyText(row.returnAmount),
    returnDate: formatDate(row.returnDate),
    printed: row.printed,
    remark: row.remark,
    operatorName: row.operator.name,
    createdAt: formatDateTime(row.createdAt),
    // 作废原因（cancelled 单展示用，2026-10-10 理由恢复可选填）
    cancelReason: row.cancelReason,
    // 编辑冲正重出的乐观锁版本（B3）+ 编辑开关（铁律 10：未作废随时可改）
    updatedAt: formatDateTime(row.updatedAt),
    // 并发令牌原样下发（不格式化）：前端编辑时回传，服务端 CAS 比较
    version: row.version,
    canCancel: row.status === 'completed',
    canEdit: row.status === 'completed',
    items: row.items.map((i) => ({
      id: Number(i.id),
      // null = 自定义行（只退钱不动库存）
      productId: i.productId != null ? Number(i.productId) : null,
      // 快照优先，存量空快照回退当前档案值（展示兜底，不回填数据）；自定义行 = 手打名称
      productName: i.productName ?? i.product?.name ?? '',
      productCode: i.productCode ?? i.product?.code ?? null,
      brand: i.brandName ?? i.product?.brand?.name ?? null,
      spec: i.spec ?? i.product?.spec ?? null,
      unitName: i.unitName ?? i.product?.unit?.name ?? null,
      qty: qtyText(i.qty),
      unitPrice: moneyText(i.unitPrice),
      // 折扣率存档（计算器结构对齐销售明细，默认 100 = 无折扣）
      discountRate: Number(i.discountRate),
      amount: moneyText(i.amount),
      // 行备注（对齐销售明细行备注）
      remark: i.remark,
      taxRate: Number(i.taxRate),
      taxAmount: moneyText(i.taxAmount),
    })),
  };
}
