// 销售单 DTO 纯映射（2026-10-24 从 sale.service 拆出，纯函数无依赖注入、可单测）。
// headDto 是列表与详情共用的单头投影（操作位 canEdit/canCancel 服务端算好供前端显隐）；
// toDto 在其上叠加明细行（身份快照优先、存量空快照回退当前档案值不回填）。
import type { Prisma } from '../../../generated/prisma-client/client.js';
import type { Settlement } from '@butler/api-contracts';
import { moneyText, qtyText, invoiceReference, type DecInput } from '../../../common/utils/money.js';
import { formatDate, formatDateTime } from '../../../common/utils/date.js';

// 单头行形状（列表 include 与详情 include 的公共字段；markPrinted 等调用点以展开传入）
export type SaleHeadRow = {
  id: bigint;
  orderNo: string;
  customerId: bigint | null;
  customer: { name: string } | null;
  status: string;
  settlement: Settlement;
  totalAmount: DecInput;
  taxTotal: DecInput;
  discountAmount: DecInput;
  invoiceType: string;
  saleDate: Date;
  completedAt: Date | null;
  cancelReason: string | null;
  remark: string | null;
  printed: boolean;
  creator: { name: string };
  createdAt: Date;
  updatedAt: Date;
  version: number;
};

export function saleHeadDto(r: SaleHeadRow) {
  return {
    id: Number(r.id),
    orderNo: r.orderNo,
    customerId: r.customerId != null ? Number(r.customerId) : null,
    customerName: r.customer?.name ?? null,
    status: r.status,
    settlement: r.settlement,
    totalAmount: moneyText(r.totalAmount),
    taxTotal: moneyText(r.taxTotal),
    discountAmount: moneyText(r.discountAmount),
    // 开票状态推导（2026-10-08 标记终版）：内部 invoice_type 列即布尔位（none ↔ general）
    invoiceStatus: r.invoiceType !== 'none' ? 'invoiced' : 'none',
    saleDate: formatDate(r.saleDate),
    completedAt: r.completedAt ? formatDateTime(r.completedAt) : null,
    cancelReason: r.cancelReason,
    remark: r.remark,
    printed: r.printed,
    creatorName: r.creator.name,
    createdAt: formatDateTime(r.createdAt),
    updatedAt: formatDateTime(r.updatedAt),
    // 并发令牌原样下发（不格式化）：前端编辑时回传，服务端 CAS 比较
    version: r.version,
    canEdit: r.status !== 'cancelled',
    canCancel: r.status !== 'cancelled',
  };
}

// 详情行形状（detail 的 include 产物；toDto 消费）
export type SaleDetailRow = Prisma.SalesOrderGetPayload<{
  include: {
    customer: { select: { name: true } };
    creator: { select: { name: true } };
    items: {
      include: {
        product: {
          include: { unit: { select: { name: true } }, brand: { select: { name: true } } };
        };
      };
    };
  };
}>;

export function saleToDto(row: SaleDetailRow) {
  return {
    ...saleHeadDto(row),
    items: row.items.map((i) => ({
      id: Number(i.id),
      productId: i.productId != null ? Number(i.productId) : null,
      // 身份快照优先（2026-10-06 spec/brand/code/名称/单位行创建时点定格），
      // 存量历史行快照为空 → 回退当前档案值，不回填数据
      productName: i.productName ?? i.product?.name ?? '',
      productCode: i.productCode ?? i.product?.code ?? null,
      brand: i.brandName ?? i.product?.brand?.name ?? null,
      spec: i.spec ?? i.product?.spec ?? null,
      unitName: i.unitName ?? i.product?.unit?.name ?? null,
      qty: qtyText(i.qty),
      listPrice: i.listPrice != null ? moneyText(i.listPrice) : null,
      unitPrice: moneyText(i.unitPrice),
      discountRate: Number(i.discountRate),
      amount: moneyText(i.amount),
      taxRate: Number(i.taxRate),
      taxAmount: moneyText(i.taxAmount),
      remark: i.remark,
    })),
  };
}

/** 开票参考（2026-09-26 价税口径，纯展示派生不落库，前后端同源 money-core
 *  invoiceReference）：应收（totalAmount）即价税合计，参考回答"其中多少是税"——
 *  无优惠 = 行快照直取（Σ不含税 / Σ税额）；有优惠 = 税基按净额，优惠按行价税
 *  占比摊到行、行内倒挤，net + tax ≡ amountWithTax ≡ 应收 一分不差 */
export function invoiceSummaryOf(
  items: Array<{ amount: DecInput; taxAmount: DecInput; taxRate: { toNumber(): number } }>,
  discountAmount: DecInput,
): { netAmount: string; taxAmount: string; amountWithTax: string } {
  const ref = invoiceReference(
    items.map((i) => ({ amount: i.amount, taxAmount: i.taxAmount, taxRate: i.taxRate.toNumber() })),
    discountAmount,
  );
  return { netAmount: ref.net, taxAmount: ref.tax, amountWithTax: ref.gross };
}
