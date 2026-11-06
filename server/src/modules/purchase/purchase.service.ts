import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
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
import { assertProductsExist, PRODUCT_DELETED_ON_WRITE } from '../../common/utils/product-assert.js';
import { nextOrderNo } from '../../common/utils/order-no.js';
import { add, lineAmount, moneyText, neg, qtyText } from '../../common/utils/money.js';
import { formatDate, formatDateTime, parseDate } from '../../common/utils/date.js';
import { dateColumnWindow } from '../../common/utils/date-window.js';
import { lastPurchasePriceRowsSql } from './purchase-last-price.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { withWriteTx } from '../../common/crud/write-tx.js';
import { finishWrite } from '../../common/crud/complete.js';
import { throwVersionConflict } from '../../common/crud/cas.js';

// 采购进货（3.4 / 5.8）：开单即入库（销售「开单即出库」的镜像，B1 单事务：锁行→改库存→写流水→写单据），两态 completed/cancelled，无草稿无在途；结算在系统外，只记「进了什么货、成本多少」，无应付/账期；供应商不建档，supplier_name 自由文本快照；进货价纯事实台账，不回写商品档案；编辑（铁律 10）未作废随时可改，单事务冲正重出（原明细 reverse 扣回 → 重建明细 → 重新入库）带乐观锁 B3；作废整单 reverse；单号 CG + 唯一索引兜并发重试（≤3 次，B2）。

const purchaseInclude = {
  creator: { select: { name: true } },
  items: {
    orderBy: { id: 'asc' as const },
  },
} satisfies Prisma.PurchaseOrderInclude;

type PurchaseRow = Prisma.PurchaseOrderGetPayload<{ include: typeof purchaseInclude }>;

// 进货行（create/update 单源构建产物；金额/数量/单价为 canonical 两位文本）
interface PurchaseLine {
  productId: number;
  productName: string;
  productCode: string | null;
  brandName: string | null;
  spec: string | null;
  unitName: string | null;
  qty: string;
  unitPrice: string;
  amount: string;
}

@Injectable()
export class PurchaseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: PurchaseListQuery) {
    // 进货日期窗（@db.Date → dateColumnWindow 闭区间）+ 关键词（单号/供应商 contains）+ 隐藏作废（默认视图态）AND 组合
    const dateRange = dateColumnWindow(query.dateFrom, query.dateTo);
    const keyword = query.keyword?.trim();
    const where = {
      ...(query.hideCancelled ? { status: { not: PURCHASE_STATUS.CANCELLED } } : {}),
      ...(dateRange ? { purchaseDate: dateRange } : {}),
      ...(keyword
        ? {
            OR: [
              { orderNo: { contains: keyword, mode: 'insensitive' as const } },
              { supplierName: { contains: keyword, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    };
    const [rows, total, agg] = await this.prisma.$transaction(
      [
        this.prisma.purchaseOrder.findMany({
          where,
          include: purchaseInclude,
          orderBy: { id: 'desc' },
          skip: (query.page - 1) * query.pageSize,
          take: query.pageSize,
        }),
        this.prisma.purchaseOrder.count({ where }),
        // 表尾合计（当前筛选全量，非当前页）：单数/进货金额
        this.prisma.purchaseOrder.aggregate({ where, _sum: { totalAmount: true } }),
      ],
      // 三查询必须同快照：否则并发开单/作废时会返回「total 说还有、list 空」或合计与列表对不上（与档案域 list 同口径）
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
    return {
      list: rows.map((r) => this.toDto(r)),
      total,
      totals: [
        { label: '单数', value: String(total) },
        { label: '进货金额', value: moneyText(agg._sum.totalAmount ?? '0') },
      ],
    };
  }

  async detail(id: number) {
    const row = await this.prisma.purchaseOrder.findUnique({
      where: { id: BigInt(id) },
      include: purchaseInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '进货单不存在或已被删除');
    return this.toDto(row);
  }

  // 进货行构建（create/update 单源）：身份快照建行时定格（编辑重建时刷新）；金额唯一取整点 lineAmount（half-up，铁律 9）
  private async buildLines(items: PurchaseItemInput[]): Promise<PurchaseLine[]> {
    await assertProductsExist(this.prisma, items.map((i) => i.productId));
    const products = await this.prisma.product.findMany({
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
    const byId = new Map(products.map((p) => [Number(p.id), p]));
    return items.map((i) => {
      const p = byId.get(i.productId);
      if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${i.productId} 不存在`);
      return {
        productId: i.productId,
        productName: p.name,
        productCode: p.code,
        brandName: p.brand?.name ?? null,
        spec: p.spec,
        unitName: p.unit?.name ?? null,
        qty: qtyText(i.qty),
        unitPrice: moneyText(i.unitPrice),
        amount: moneyText(lineAmount(i.unitPrice, i.qty)),
      };
    });
  }

  // 按商品合并行数量（同单同品多行合并为一次库存变动），Decimal 防字符串形态坑；入库/冲正循环按商品 id 序消费防死锁
  private mergeQtyByProduct(lines: PurchaseLine[]): Map<number, ReturnType<typeof add>> {
    const m = new Map<number, ReturnType<typeof add>>();
    for (const l of lines) {
      m.set(l.productId, add(m.get(l.productId) ?? '0', l.qty));
    }
    return m;
  }

  async create(dto: PurchaseCreateDto, operator: JwtUserPayload, ip: string) {
    const lines = await this.buildLines(dto.items);
    const total = this.totalOf(lines);

    // 单号走计数器原子取号：必须在事务外——计数器行锁持有到事务提交，放进事务内会让同一天的开单串行化；代价是业务回滚时该号作废（允许跳号）
    const orderNo = await nextOrderNo(this.prisma, 'purchase_orders');

    // guardDb 包整段事务（2026-11-04 审查 F4）：预检（assertProductsExist）到写明细之间商品可能被删，
    // 那时 FK RESTRICT 抛 P2003，不映射就是一发 500「系统繁忙」；文案单源在 PRODUCT_DELETED_ON_WRITE
    const result = await withWriteTx(
      this.prisma,
      { fk: PRODUCT_DELETED_ON_WRITE, context: 'purchaseCreate' },
      async (tx) => {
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
                unitPrice: l.unitPrice,
                amount: l.amount,
              })),
            },
          },
          select: { id: true },
        });

        // 开单即入库（purchase_in 流水；商品 id 序防死锁）
        const ordered = [...this.mergeQtyByProduct(lines).entries()].sort((a, b) => a[0] - b[0]);
        for (const [productId, qty] of ordered) {
          await this.inventory.changeStock(tx, {
            productId,
            changeQty: qty,
            bizType: INVENTORY_BIZ_TYPES.PURCHASE_IN,
            bizId: Number(created.id),
            operatorId: Number(operator.sub),
          });
        }

        // 审计同事务（九段第 8 段）：写与痕一起提交，进程中断不会留下「入了库但查不到谁开的单」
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
            ip,
          },
          { tx },
        );

        // 写后响应必须在同一事务内读全（与详情同 include）：提交后再回读，撞上并发作废就会把已成功的开单报成「不存在」
        const row = await tx.purchaseOrder.findUnique({
          where: { id: created.id },
          include: purchaseInclude,
        });
        if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '进货单不存在或已被删除');
        return finishWrite(tx, this.toDto(row));
      },
    );
    return result;
  }

  // ---------------- 编辑（铁律 10 对齐销售单：未作废随时可改，冲正重出） ----------------

  async update(dto: PurchaseUpdateDto, operator: JwtUserPayload, ip: string) {
    const lines = await this.buildLines(dto.items);
    const total = this.totalOf(lines);

    let reversedCount = 0;
    const updated = await withWriteTx(
      this.prisma,
      {
        notFound: { code: ERR.ORDER.NOT_EDITABLE, message: '单据已被他人修改，请刷新后重试' },
        context: 'purchaseUpdate',
      },
      async (tx) => {
      const order = await tx.purchaseOrder.findUnique({
        where: { id: BigInt(dto.id) },
        select: { status: true, version: true, orderNo: true },
      });
      if (!order) throw new BizException(ERR.ORDER.NOT_EDITABLE, '进货单不存在或已被删除');
      if (order.status !== PURCHASE_STATUS.COMPLETED) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '仅已入库的进货单可编辑');
      }
      // 乐观锁 = version CAS（与销售编辑同口径）：比较单调自增整型，不比较秒级 updated_at 渲染串（同秒两次编辑会互相看不见）；本路径没有 FOR UPDATE，快路径比对仅用于文案，正确性由下方 CAS 写入保证（铁律 13）
      if (order.version !== dto.expectedVersion) {
        // 与档案域同形状：带 currentVersion + 统一计数，前端才能「只换令牌、内容不动再点一次」
        throwVersionConflict({
          domain: 'purchase',
          code: ERR.ORDER.NOT_EDITABLE,
          message: '单据已被他人修改，请刷新后重试',
          currentVersion: order.version,
          expectedVersion: dto.expectedVersion,
        });
      }

      // 冲正：原明细 reverse 扣回（进货是入库方向，反向 = 取负——退货服务同款）
      const oldItems = await tx.purchaseItem.findMany({
        where: { purchaseId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      for (const i of oldItems) {
        await this.inventory.changeStock(tx, {
          productId: Number(i.productId),
          changeQty: neg(i.qty),
          bizType: INVENTORY_BIZ_TYPES.REVERSE_PURCHASE,
          bizId: dto.id,
          operatorId: Number(operator.sub),
          remark: '进货单修改冲正重出',
        });
      }
      reversedCount = oldItems.length;

      // 重建明细（身份快照行创建时点重新定格）并重新入库
      await tx.purchaseItem.deleteMany({ where: { purchaseId: BigInt(dto.id) } });
      // CAS 写入：version 谓词不命中 = 并发者已改过 → P2025 → guardDb 翻译为"已被他人修改"
      const row = await guardDb(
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
                  unitPrice: l.unitPrice,
                  amount: l.amount,
                })),
              },
            },
            include: purchaseInclude,
          }),
        {
          context: 'purchaseUpdate',
          notFound: {
            code: ERR.ORDER.NOT_EDITABLE,
            message: '单据已被他人修改，请刷新后重试',
          },
        },
      );

      const ordered = [...this.mergeQtyByProduct(lines).entries()].sort((a, b) => a[0] - b[0]);
      for (const [productId, qty] of ordered) {
        await this.inventory.changeStock(tx, {
          productId,
          changeQty: qty,
          bizType: INVENTORY_BIZ_TYPES.PURCHASE_IN,
          bizId: dto.id,
          operatorId: Number(operator.sub),
        });
      }
      // 审计同事务：编辑是不可逆动作（冲正重出），写与痕必须一起提交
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
          ip,
        },
        { tx },
      );
      return finishWrite(tx, this.toDto(row));
      },
    ).catch(async (e) => {
      // 并发编辑落败方：两个请求在 READ COMMITTED 下都读到同一个旧 version，pre-check 必过，
      // 真冲突在 CAS 那步以 P2025 出现、guardDb 只给一句中文。这里补一次回查带上 currentVersion，
      // 前端才能「只换令牌、内容不动再点一次」；回查不到（单据被删）原样上抛。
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

  // ---------------- 作废（管理员） ----------------

  async cancel(dto: PurchaseCancelDto, operator: JwtUserPayload, ip: string) {
    await withWriteTx(
      this.prisma,
      {
        notFound: { code: ERR.ORDER.NOT_CANCELLABLE, message: '单据已被他人修改，请刷新后重试' },
        context: 'purchaseCancel',
      },
      async (tx) => {
      const order = await tx.purchaseOrder.findUnique({
        where: { id: BigInt(dto.id) },
        select: { status: true, version: true, orderNo: true },
      });
      if (!order) throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '进货单不存在或已被删除');
      if (order.status !== PURCHASE_STATUS.COMPLETED) {
        throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该进货单已作废');
      }
      // 整单 reverse 回滚库存（进货是入库方向，反向 = 取负）
      const items = await tx.purchaseItem.findMany({
        where: { purchaseId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      for (const i of items) {
        await this.inventory.changeStock(tx, {
          productId: Number(i.productId),
          changeQty: neg(i.qty),
          bizType: INVENTORY_BIZ_TYPES.REVERSE_PURCHASE,
          bizId: dto.id,
          operatorId: Number(operator.sub),
          remark: '进货单作废回滚',
        });
      }
      // 作废也要推进 version：否则「编辑」与「作废」并发时编辑方的 CAS 看不到作废（version 未变），会把新内容写进已作废的单据；状态条件更新 + version 自增要命中同一条 CAS 链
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
      // 审计同事务：作废是不可逆动作，写与痕必须一起提交
      await this.opLog.log(
        {
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.PURCHASE,
          action: LOG_ACTIONS.PURCHASE_CANCEL,
          targetId: BigInt(dto.id),
          targetDesc: `进货单 ${order.orderNo}`,
          detail: { cancelReason: dto.cancelReason },
          ip,
        },
        { tx },
      );
      return finishWrite(tx, { success: true as const });
      },
    );
    return { success: true as const };
  }

  // 最近进货价参考（进货开单录价参考）：商品集 → 每品最近一次进货（纯事实，不回写档案）
  async lastPrice(query: PurchaseLastPriceQuery) {
    const rows = await this.prisma.$queryRaw<
      Array<{
        product_id: bigint;
        unit_price: Prisma.Decimal;
        qty: Prisma.Decimal;
        purchase_date: Date;
        order_no: string;
      }>
    >(lastPurchasePriceRowsSql(query.productIds));
    return {
      list: rows.map((r) => ({
        productId: Number(r.product_id),
        unitPrice: moneyText(r.unit_price),
        qty: qtyText(r.qty),
        purchaseDate: formatDate(r.purchase_date),
        orderNo: r.order_no,
      })),
    };
  }

  // 进货金额 = Σ行金额（行金额已 round2，Decimal 相加不引入新舍入点）
  private totalOf(lines: PurchaseLine[]) {
    return add(...lines.map((l) => l.amount));
  }

  private toDto(row: PurchaseRow) {
    return {
      id: Number(row.id),
      orderNo: row.orderNo,
      supplierName: row.supplierName,
      status: row.status,
      totalAmount: moneyText(row.totalAmount),
      purchaseDate: formatDate(row.purchaseDate),
      cancelReason: row.cancelReason,
      remark: row.remark,
      creatorName: row.creator.name,
      createdAt: formatDateTime(row.createdAt),
      updatedAt: formatDateTime(row.updatedAt),
      // 并发令牌原样下发（不格式化）：前端编辑时回传，服务端 CAS 比较
      version: row.version,
      canEdit: row.status === PURCHASE_STATUS.COMPLETED,
      canCancel: row.status === PURCHASE_STATUS.COMPLETED,
      items: row.items.map((i) => ({
        id: Number(i.id),
        productId: Number(i.productId),
        productName: i.productName,
        productCode: i.productCode,
        brandName: i.brandName,
        spec: i.spec,
        unitName: i.unitName,
        qty: qtyText(i.qty),
        unitPrice: moneyText(i.unitPrice),
        amount: moneyText(i.amount),
      })),
    };
  }
}


