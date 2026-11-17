import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import { toWireId } from '../../common/utils/wire-id.js';
import {
  ERR,
  IDEMPOTENCY_SCOPE,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
  PURCHASE_STATUS,
} from '@butler/api-contracts';
import type {
  PurchaseCancelDto,
  PurchaseCreateDto,
  PurchaseItemInput,
  PurchaseLastPriceQuery,
  PurchaseListQuery,
  PurchaseUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/stock/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { assertProductsPresent } from '../../common/utils/product-assert.js';
import { nextOrderNo } from '../../common/utils/order-no.js';
import { add, lineAmount, moneyText, neg, qtyText } from '../../common/utils/money.js';
import { formatDate, formatDateTime, parseDate } from '../../common/utils/date.js';
import { lastPurchasePriceRowsSql } from './purchase-last-price.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { withWriteTx } from '../../common/crud/write-tx.js';
import { assertCasVersion, throwVersionConflict, type CasDomain } from '../../common/crud/cas.js';
import { withIdempotency } from '../../common/idempotency-lite/with-idempotency.js';
import { hashIdempotencyRequest } from '../../common/idempotency-lite/request-hash.js';
import { lockProductsForEdit } from '../../common/db/lock-products.js';

interface PurchaseLine {
  productId: number;
  productName: string;
  productCode: string | null;
  brandName: string | null;
  spec: string | null;
  unitName: string | null;
  qty: string;
  purchaseUnitPrice: string;
  lineAmount: string;
}

const PURCHASE_CAS: CasDomain = {
  domain: 'purchase',
  notFound: { code: ERR.ORDER.NOT_EDITABLE, message: '进货单不存在或已被删除' },
  conflict: { code: ERR.ORDER.NOT_EDITABLE, message: '单据已被他人修改，请刷新后重试' },
};

type PurchaseItemRaw = {
  id: bigint;
  productId: bigint;
  productName: string;
  productCode: string | null;
  brandName: string | null;
  spec: string | null;
  unitName: string | null;
  qty: string;
  purchaseUnitPrice: string;
  lineAmount: string;
};

type PurchaseDetailRow = {
  id: bigint;
  orderNo: string;
  supplierName: string | null;
  status: string;
  totalAmount: string;
  purchaseDate: Date;
  cancelReason: string | null;
  remark: string | null;
  creatorName: string;
  createdAt: Date;
  updatedAt: Date;
  version: number;
  items: PurchaseItemRaw[];
};

type PurchasePageRaw = {
  id: bigint | null;
  orderNo: string | null;
  supplierName: string | null;
  status: string | null;
  totalAmount: string | null;
  purchaseDate: Date | null;
  cancelReason: string | null;
  remark: string | null;
  creatorName: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
  version: number | null;
  totalCount: bigint | number;
  sumTotal: string | null;
  items: PurchaseItemRaw[];
};

@Injectable()
export class PurchaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: PurchaseListQuery) {
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (query.hideCancelled) conditions.push(Prisma.sql`po.status <> 'cancelled'::"PurchaseStatus"`);
    if (query.dateFrom) conditions.push(Prisma.sql`po.purchase_date >= ${query.dateFrom}::date`);
    if (query.dateTo) conditions.push(Prisma.sql`po.purchase_date <= ${query.dateTo}::date`);
    if (query.keyword?.trim()) {
      const keyword = `%${query.keyword.trim()}%`;
      conditions.push(Prisma.sql`(po.order_no ILIKE ${keyword} OR po.supplier_name ILIKE ${keyword})`);
    }
    const whereSql = Prisma.join(conditions, ' AND ');
    const offset = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<PurchasePageRaw[]>`
      WITH filtered AS (
        SELECT po.id, po.purchase_date, po.total_amount
        FROM purchase_orders po
        WHERE ${whereSql}
      ),
      page AS (
        SELECT f.id, f.purchase_date, row_number() OVER (ORDER BY f.purchase_date DESC, f.id DESC) AS rn
        FROM filtered f
        ORDER BY f.purchase_date DESC, f.id DESC
        LIMIT ${query.pageSize} OFFSET ${offset}
      ),
      totals AS (
        SELECT count(*)::bigint AS total_count, COALESCE(SUM(f.total_amount), 0) AS sum_total
        FROM filtered f
      )
      SELECT po.id, po.order_no AS "orderNo", po.supplier_name AS "supplierName", po.status::text AS status,
             po.total_amount::text AS "totalAmount", po.purchase_date AS "purchaseDate",
             po.cancel_reason AS "cancelReason", po.remark, cr.name AS "creatorName",
             po.created_at AS "createdAt", po.updated_at AS "updatedAt", po.version,
             t.total_count AS "totalCount", t.sum_total::text AS "sumTotal", ii.items
      FROM totals t
      LEFT JOIN page p ON TRUE
      LEFT JOIN purchase_orders po ON po.id = p.id
      LEFT JOIN users cr ON cr.id = po.creator_id
      LEFT JOIN LATERAL (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'id', pi.id, 'productId', pi.product_id, 'productName', pi.product_name,
          'productCode', pi.product_code, 'brandName', pi.brand_name, 'spec', pi.spec,
          'unitName', pi.unit_name, 'qty', pi.qty::text, 'purchaseUnitPrice', pi.purchase_unit_price::text,
          'lineAmount', pi.line_amount::text
        ) ORDER BY pi.id), '[]'::jsonb) AS items
        FROM purchase_items pi WHERE pi.purchase_id = po.id
      ) ii ON TRUE
      ORDER BY p.rn
    `;
    const total = Number(rows[0]?.totalCount ?? 0);
    const list = rows
      .filter((row): row is PurchasePageRaw & { id: bigint } => row.id != null)
      .map((row) => this.toDto(this.toPurchaseRow(row)));
    return {
      list,
      total,
      totals: [
        { label: '单数', value: String(total) },
        { label: '进货金额', value: moneyText(rows[0]?.sumTotal ?? '0') },
      ],
    };
  }

  private toPurchaseRow(row: PurchasePageRaw & { id: bigint }): PurchaseDetailRow {
    return row as unknown as PurchaseDetailRow;
  }

  async detail(id: bigint) {
    const row = await this.loadPurchaseRow(this.prisma, id);
    return this.toDto(row);
  }

  private async loadPurchaseRow(
    db: Pick<Prisma.TransactionClient, '$queryRaw'>,
    id: bigint,
  ): Promise<PurchaseDetailRow> {
    const rows = await db.$queryRaw<PurchaseDetailRow[]>`
      SELECT po.id, po.order_no AS "orderNo", po.supplier_name AS "supplierName",
             po.status::text AS status, po.total_amount::text AS "totalAmount",
             po.purchase_date AS "purchaseDate", po.cancel_reason AS "cancelReason",
             po.remark, cr.name AS "creatorName", po.created_at AS "createdAt",
             po.updated_at AS "updatedAt", po.version,
             COALESCE(ii.items, '[]'::jsonb) AS items
      FROM purchase_orders po
      LEFT JOIN users cr ON cr.id = po.creator_id
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object(
          'id', pi.id, 'productId', pi.product_id, 'productName', pi.product_name,
          'productCode', pi.product_code, 'brandName', pi.brand_name, 'spec', pi.spec,
          'unitName', pi.unit_name, 'qty', pi.qty::text,
          'purchaseUnitPrice', pi.purchase_unit_price::text, 'lineAmount', pi.line_amount::text
        ) ORDER BY pi.id) AS items
        FROM purchase_items pi WHERE pi.purchase_id = po.id
      ) ii ON TRUE
      WHERE po.id = ${id}
    `;
    const row = rows[0];
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '进货单不存在或已被删除');
    return row;
  }

  private async buildLines(
    items: PurchaseItemInput[],
    db: Pick<Prisma.TransactionClient, 'product'> = this.prisma,
  ): Promise<PurchaseLine[]> {
    const products = await db.product.findMany({
      where: { id: { in: items.map((i) => BigInt(i.productId)) } },
      select: {
        id: true,
        name: true,
        code: true,
        spec: true,
        brand: { select: { name: true } },
        unit: { select: { name: true } },
      },
    });
    assertProductsPresent(
      items.map((i) => i.productId),
      products.map((p) => p.id),
    );
    const byId = new Map(products.map((p) => [p.id, p]));
    return items.map((i) => {
      const p = byId.get(BigInt(i.productId));
      if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${i.productId} 不存在`);
      return {
        productId: i.productId,
        productName: p.name,
        productCode: p.code,
        brandName: p.brand?.name ?? null,
        spec: p.spec,
        unitName: p.unit?.name ?? null,
        qty: qtyText(i.qty),
        purchaseUnitPrice: moneyText(i.purchaseUnitPrice),
        lineAmount: moneyText(lineAmount(i.purchaseUnitPrice, i.qty)),
      };
    });
  }

  private mergeQtyByProduct(lines: PurchaseLine[]): Map<number, ReturnType<typeof add>> {
    const m = new Map<number, ReturnType<typeof add>>();
    for (const l of lines) {
      m.set(l.productId, add(m.get(l.productId) ?? '0', l.qty));
    }
    return m;
  }

  async create(dto: PurchaseCreateDto, operator: JwtUserPayload) {
    return withIdempotency(
      this.prisma,
      {
        userId: BigInt(operator.sub),
        scope: IDEMPOTENCY_SCOPE.PURCHASE_CREATE,
        key: dto.idempotencyKey,
        requestHash: hashIdempotencyRequest(dto),
      },
      async (tx, orderNo) => {
        const lockIds = new Set<bigint>();
        for (const i of dto.items) lockIds.add(BigInt(i.productId));
        await lockProductsForEdit(tx, lockIds);

        const lines = await this.buildLines(dto.items, tx);
        const total = this.totalOf(lines);

        const created = await tx.purchaseOrder.create({
          data: {
            orderNo,
            supplierName: dto.supplierName,
            status: PURCHASE_STATUS.COMPLETED,
            totalAmount: moneyText(total),
            purchaseDate: parseDate(dto.purchaseDate),
            remark: dto.remark,
            creatorId: BigInt(operator.sub),
            items: {
              create: lines.map((l) => ({
                productId: BigInt(l.productId),
                productName: l.productName,
                productCode: l.productCode,
                brandName: l.brandName,
                spec: l.spec,
                unitName: l.unitName,
                qty: l.qty,
                purchaseUnitPrice: l.purchaseUnitPrice,
                lineAmount: l.lineAmount,
              })),
            },
          },
          select: { id: true },
        });

        const ordered = [...this.mergeQtyByProduct(lines).entries()].sort((a, b) => a[0] - b[0]);
        for (const [productId, qty] of ordered) {
          await this.inventory.changeStock(tx, {
            productId: BigInt(productId),
            changeQty: qty,
            bizType: INVENTORY_BIZ_TYPES.PURCHASE_IN,
            bizId: created.id,
            operatorId: BigInt(operator.sub),
          });
        }

        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PURCHASE,
            action: LOG_ACTIONS.PURCHASE_CREATE,
            targetId: created.id,
            targetDesc: `进货单 ${orderNo}`,
            detail: {
              totalAmount: moneyText(total),
              purchaseDate: dto.purchaseDate,
              supplierName: dto.supplierName,
            },
          },
          { tx },
        );

        const row = await this.loadPurchaseRow(tx, created.id);
        const response = this.toDto(row);
        return { response };
      },
      () => nextOrderNo(this.prisma, 'purchase_orders'),
    );
  }

  private async lockPurchaseOrder(tx: Prisma.TransactionClient, id: number): Promise<{ status: string; version: number; orderNo: string }> {
    const rows = await tx.$queryRaw<Array<{ status: string; version: number; orderNo: string }>>`
      SELECT status::text AS status, version, order_no AS "orderNo" FROM purchase_orders WHERE id = ${BigInt(id)} FOR UPDATE
    `;
    const row = rows[0];
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '进货单不存在或已被删除');
    return row;
  }

  async update(dto: PurchaseUpdateDto, operator: JwtUserPayload) {
    const requestedProductIds = dto.items.map((i) => i.productId);
    if (requestedProductIds.length > 0) {
      const foundProducts = await this.prisma.product.findMany({
        where: { id: { in: requestedProductIds.map((id) => BigInt(id)) } },
        select: { id: true },
      });
      assertProductsPresent(
        requestedProductIds,
        foundProducts.map((p) => p.id),
      );
    }

    let reversedCount = 0;
    const updated = await withWriteTx(
      this.prisma,
      {
        notFound: { code: ERR.ORDER.NOT_EDITABLE, message: '单据已被他人修改，请刷新后重试' },
        context: 'purchaseUpdate',
      },
      async (tx) => {
      const order = await this.lockPurchaseOrder(tx, dto.id);
      if (order.status !== PURCHASE_STATUS.COMPLETED) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '仅已入库的进货单可编辑');
      }

      assertCasVersion(order, PURCHASE_CAS, dto.expectedVersion);

      const oldItems = await tx.purchaseItem.findMany({
        where: { purchaseId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });

      const lockIds = new Set<bigint>();
      for (const i of oldItems) lockIds.add(i.productId);
      for (const i of dto.items) lockIds.add(BigInt(i.productId));
      await lockProductsForEdit(tx, lockIds);

      const lines = await this.buildLines(dto.items, tx);
      const total = this.totalOf(lines);

      for (const i of oldItems) {
        await this.inventory.changeStock(tx, {
          productId: i.productId,
          changeQty: neg(i.qty),
          bizType: INVENTORY_BIZ_TYPES.REVERSE_PURCHASE,
          bizId: BigInt(dto.id),
          operatorId: BigInt(operator.sub),
          remark: '进货单修改冲正重出',
        });
      }
      reversedCount = oldItems.length;

      await tx.purchaseItem.deleteMany({ where: { purchaseId: BigInt(dto.id) } });

      await guardDb(
        () =>
          tx.purchaseOrder.update({
            where: { id: BigInt(dto.id), version: dto.expectedVersion },
            data: {
              supplierName: dto.supplierName,
              totalAmount: moneyText(total),
              purchaseDate: parseDate(dto.purchaseDate),
              remark: dto.remark,
              version: { increment: 1 },
              items: {
                create: lines.map((l) => ({
                  productId: BigInt(l.productId),
                  productName: l.productName,
                  productCode: l.productCode,
                  brandName: l.brandName,
                  spec: l.spec,
                  unitName: l.unitName,
                  qty: l.qty,
                  purchaseUnitPrice: l.purchaseUnitPrice,
                  lineAmount: l.lineAmount,
                })),
              },
            },
            select: { id: true },
          }),
        {
          context: 'purchaseUpdate',
          notFound: {
            code: ERR.ORDER.NOT_EDITABLE,
            message: '单据已被他人修改，请刷新后重试',
          },
        },
      );
      const row = await this.loadPurchaseRow(tx, BigInt(dto.id));

      const ordered = [...this.mergeQtyByProduct(lines).entries()].sort((a, b) => a[0] - b[0]);
      for (const [productId, qty] of ordered) {
        await this.inventory.changeStock(tx, {
          productId: BigInt(productId),
          changeQty: qty,
          bizType: INVENTORY_BIZ_TYPES.PURCHASE_IN,
          bizId: BigInt(dto.id),
          operatorId: BigInt(operator.sub),
        });
      }

      await this.opLog.log(
        {
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.PURCHASE,
          action: LOG_ACTIONS.PURCHASE_UPDATE,
          targetId: BigInt(dto.id),
          targetDesc: `进货单 ${row.orderNo}`,
          detail: {
            totalAmount: moneyText(total),
            reversedLines: reversedCount,
            expectedVersion: dto.expectedVersion,
          },
        },
        { tx },
      );
      return this.toDto(row);
      },
    ).catch(async (e) => {

      if (
        e instanceof BizException &&
        e.bizCode === ERR.ORDER.NOT_EDITABLE &&
        e.bizMessage === '单据已被他人修改，请刷新后重试'
      ) {
        const still = await this.prisma.purchaseOrder.findUnique({
          where: { id: BigInt(dto.id) },
          select: { version: true },
        });
        if (still) {
          throwVersionConflict({
            domain: 'purchase',
            code: ERR.ORDER.NOT_EDITABLE,
            message: '单据已被他人修改，请刷新后重试',
            currentVersion: still.version,
            expectedVersion: dto.expectedVersion,
          });
        }
      }
      throw e;
    });
    return updated;
  }

  async cancel(dto: PurchaseCancelDto, operator: JwtUserPayload) {
    await withWriteTx(
      this.prisma,
      {
        notFound: { code: ERR.ORDER.NOT_CANCELLABLE, message: '单据已被他人修改，请刷新后重试' },
        context: 'purchaseCancel',
      },
      async (tx) => {
      const order = await this.lockPurchaseOrder(tx, dto.id);
      if (order.status !== PURCHASE_STATUS.COMPLETED) {
        throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该进货单已作废');
      }

      const items = await tx.purchaseItem.findMany({
        where: { purchaseId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      for (const i of items) {
        await this.inventory.changeStock(tx, {
          productId: i.productId,
          changeQty: neg(i.qty),
          bizType: INVENTORY_BIZ_TYPES.REVERSE_PURCHASE,
          bizId: BigInt(dto.id),
          operatorId: BigInt(operator.sub),
          remark: '进货单作废回滚',
        });
      }

      await guardDb(
        () =>
          tx.purchaseOrder.update({
            where: { id: BigInt(dto.id), version: order.version },
            data: {
              status: PURCHASE_STATUS.CANCELLED,
              cancelReason: dto.cancelReason,
              cancelledBy: BigInt(operator.sub),
              cancelledAt: new Date(),
              version: { increment: 1 },
            },
          }),
        {
          context: 'purchaseCancel',
          notFound: { code: ERR.ORDER.NOT_CANCELLABLE, message: '单据已被他人修改，请刷新后重试' },
        },
      );

      await this.opLog.log(
        {
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.PURCHASE,
          action: LOG_ACTIONS.PURCHASE_CANCEL,
          targetId: BigInt(dto.id),
          targetDesc: `进货单 ${order.orderNo}`,
          detail: { cancelReason: dto.cancelReason },
        },
        { tx },
      );
      return { success: true as const };
      },
    );
    return { success: true as const };
  }

  async lastPrice(query: PurchaseLastPriceQuery) {
    const rows = await this.prisma.$queryRaw<
      Array<{
        product_id: bigint;
        purchase_unit_price: Prisma.Decimal;
        qty: Prisma.Decimal;
        purchase_date: Date;
        order_no: string;
      }>
    >(lastPurchasePriceRowsSql(query.productIds));
    return {
      list: rows.map((r) => ({
        productId: toWireId(r.product_id),
        purchaseUnitPrice: moneyText(r.purchase_unit_price),
        qty: qtyText(r.qty),
        purchaseDate: formatDate(r.purchase_date),
        orderNo: r.order_no,
      })),
    };
  }

  private totalOf(lines: PurchaseLine[]) {
    return add(...lines.map((l) => l.lineAmount));
  }

  private toDto(row: PurchaseDetailRow) {
    return {
      id: toWireId(row.id),
      orderNo: row.orderNo,
      supplierName: row.supplierName,
      status: row.status,
      totalAmount: moneyText(row.totalAmount),
      purchaseDate: formatDate(row.purchaseDate),
      cancelReason: row.cancelReason,
      remark: row.remark,
      creatorName: row.creatorName,
      createdAt: formatDateTime(row.createdAt),
      updatedAt: formatDateTime(row.updatedAt),

      version: row.version,
      canEdit: row.status === PURCHASE_STATUS.COMPLETED,
      canCancel: row.status === PURCHASE_STATUS.COMPLETED,
      items: row.items.map((i) => ({
        id: toWireId(i.id),
        productId: toWireId(i.productId),
        productName: i.productName,
        productCode: i.productCode,
        brandName: i.brandName,
        spec: i.spec,
        unitName: i.unitName,
        qty: qtyText(i.qty),
        purchaseUnitPrice: moneyText(i.purchaseUnitPrice),
        lineAmount: moneyText(i.lineAmount),
      })),
    };
  }
}