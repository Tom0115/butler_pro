import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
  type Settlement,
} from '@butler/api-contracts';
import type {
  SaleLastPriceQuery,
  SalesCancelDto,
  SalesCreateDto,
  SalesInvoiceUpdateDto,
  SalesListQuery,
  SalesUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { nextOrderNo, retryOnOrderNoConflict } from '../../common/utils/order-no.js';
import { add, lineAmount, taxOf, dec, moneyText, qtyText, invoiceReference, type DecInput } from '../../common/utils/money.js';
import { formatDate, formatDateTime, parseDate } from '../../common/utils/date.js';
import { assertNoDuplicateProductIds } from '../../common/utils/order-items.js';
import { assertProductsExist } from '../../common/utils/product-assert.js';
import { buildItemSearchText, splitAliasText, splitKeywords } from '../../common/utils/search-text.js';
import { OperationLogService } from '../system/operation-log.service.js';
import { SaleOutboundService, type SaleOutboundLine } from './sale-outbound.service.js';
import { applyOrderDiscount } from './sale-discount.rules.js';
import { lastPriceRowsSql } from './sale-last-price.js';
import { type JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 销售模块（REQUIREMENTS 3.2 / 5.2 / 规则 C 组）：
 * - 开单即出库（C1）：提交 = 单事务 锁单出号 → 逐商品（id 序）changeStock 扣库存
 *   （sale_out；库存允许为负不拦截，见 C2）；状态机仅 已出库/已作废 两态
 * - 结算分现结/赊账（settlement）：销售只记应收金额，赊账进客户往来余额（见 fund）
 * - 编辑：completed 自动冲正重出（reverse 回加库存 → 按新明细立即重出）
 * - 作废（管理员 sale.void）：整单回滚库存（reverse）
 */

type Tx = Prisma.TransactionClient;

@Injectable()
export class SaleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly outboundSvc: SaleOutboundService,
  ) {}

  // ---------------- 查询 ----------------

  /** 列表/明细汇总共用的筛选项（hideCancelled 仅在未显式筛状态时生效；itemSummary 契约
   *  继承 ListQuery 仅去分页，开票筛选同样可用。productKeyword 不在此列——两段式反查
   *  见 list() 与 productOrderIds） */
  private listWhere(query: SalesListQuery) {
    // 销售日期窗口（YYYY-MM-DD 闭区间；saleDate 是 @db.Date 纯日期列，无时分秒边界问题）
    const saleDateRange = {
      ...(query.dateFrom ? { gte: parseDate(query.dateFrom) } : {}),
      ...(query.dateTo ? { lte: parseDate(query.dateTo) } : {}),
    };
    return {
      ...(query.status ? { status: query.status } : {}),
      ...(query.hideCancelled && !query.status ? { status: { not: 'cancelled' as const } } : {}),
      ...(Object.keys(saleDateRange).length > 0 ? { saleDate: saleDateRange } : {}),
      ...(query.customerId != null ? { customerId: BigInt(query.customerId) } : {}),
      ...(query.creatorId != null ? { creatorId: BigInt(query.creatorId) } : {}),
      // 开票标记筛选（2026-10-08 标记终版）：内部 invoice_type 列即布尔位
      ...(query.invoiceStatus === 'none'
        ? { invoiceType: 'none' as const }
        : query.invoiceStatus === 'invoiced'
          ? { invoiceType: { not: 'none' as const } }
          : {}),
      // 打印状态（送货单"未打印"清单，2026-10-07）
      ...(query.printed != null ? { printed: query.printed } : {}),
    };
  }

  async list(query: SalesListQuery) {
    const base = this.listWhere(query);
    // 全文检索（2026-10-08 定稿：融合商品维度，原 keyword + productKeyword 双框并一）：
    // 空格分词多词 AND，每词命中 = 单头（单号/客户名）OR 明细（行级/档案
    // searchText）——同单全词满足（跨词可跨行，"客户名 商品"交叉检索自然成立）。
    // 明细维度走两段式反查拿词命中单 id 集（IN 形状吃 trgm GIN）；极宽词降级
    // Prisma some 形状（慢而正确）。纯符号输入分词为空 = 不约束
    let where: Prisma.SalesOrderWhereInput = base;
    const words = query.keyword?.trim() ? splitKeywords(query.keyword) : [];
    if (words.length > 0) {
      const perWord = await Promise.all(
        words.map(async (w) => {
          const headerArm: Prisma.SalesOrderWhereInput = {
            OR: [
              // 词经 splitKeywords 已统一小写，单头字段存原大小写（XS…）——contains
              // 必须 insensitive（坑 55 同族：形态归一后的跨形态比较要显式声明）
              { orderNo: { contains: w, mode: 'insensitive' } },
              { customer: { name: { contains: w, mode: 'insensitive' } } },
            ],
          };
          const ids = await this.productOrderIds([w]);
          const itemArm: Prisma.SalesOrderWhereInput =
            ids === null ? this.productFallbackWhere([w]) : { id: { in: ids } };
          return { OR: [headerArm, itemArm] } satisfies Prisma.SalesOrderWhereInput;
        }),
      );
      where = { AND: [base, ...perWord] };
    }
    const [rows, total, agg] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where,
        include: { customer: { select: { name: true } }, creator: { select: { name: true } } },
        orderBy: [{ saleDate: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.salesOrder.count({ where }),
      // 合计（当前筛选全量，非当前页）：应收 + 优惠一次聚合；折前 ≡ 应收 + 优惠
      // 恒等式冗余不单列；单数即 total——对账结论区自含，不依赖分页器元数据
      this.prisma.salesOrder.aggregate({ _sum: { totalAmount: true, discountAmount: true }, where }),
    ]);
    return {
      list: rows.map((r) => ({ ...this.headDto(r), items: undefined })),
      total,
      totals: [
        { label: '单数', value: String(total) },
        { label: '应收', value: moneyText(dec(agg._sum.totalAmount ?? '0')) },
        { label: '优惠', value: moneyText(dec(agg._sum.discountAmount ?? '0')) },
      ],
    };
  }

  /** 商品关键词反查（两段式第一段）：INTERSECT(每词 UNION(行级支, 档案支))——每支
   *  单字段 LIKE 才能吃 trgm GIN（基准实测 100 万行窄词 8ms vs Prisma items.some 跨表
   *  OR 形状 ~142ms 废索引）。命中语义"同单包含全部词"（跨行命中亦算——搜的是这单
   *  有没有这些货，不关心哪一行）；行级支 = 当时形态（原词+首字母），档案支 = 现在
   *  形态（全拼/别名/品牌）。词经 splitKeywords 归一（符号已除，无 LIKE 通配注入）。
   *  返回 null = 命中单过多（IN 列表失真），调用方降级 */
  private async productOrderIds(words: string[]): Promise<bigint[] | null> {
    const TOO_MANY = 20000;
    const arms = words.map((w) => {
      const like = `%${w}%`;
      return Prisma.sql`(
        SELECT sales_order_id FROM sales_order_items WHERE search_text LIKE ${like}
        UNION
        SELECT i.sales_order_id FROM sales_order_items i
        JOIN products p ON p.id = i.product_id WHERE p.search_text LIKE ${like}
      )`;
    });
    let combined = arms[0];
    for (let k = 1; k < arms.length; k++) combined = Prisma.sql`${combined} INTERSECT ${arms[k]}`;
    const rows = await this.prisma.$queryRaw<{ id: bigint }[]>(
      Prisma.sql`SELECT DISTINCT sales_order_id AS id FROM (${combined}) t`,
    );
    return rows.length > TOO_MANY ? null : rows.map((r) => r.id);
  }

  /** 降级路径（极宽词）：Prisma some 形状，同行逐词跨路 OR——语义与反查版一致仅收窄到
   *  同行（退化场景差异可忽略），慢而正确 */
  private productFallbackWhere(words: string[]): Prisma.SalesOrderWhereInput {
    return {
      items: {
        some: {
          AND: words.map((w) => ({
            OR: [{ searchText: { contains: w } }, { product: { searchText: { contains: w } } }],
          })),
        },
      },
    };
  }

  /** 开单人选项（业务员筛选，2026-10-06 筛选定稿）：销售单创建者去重——数据来自单据
   *  本身（distinct creatorId），无需系统用户管理权限，且天然只列真正开过单的人 */
  async creatorOptions() {
    const rows = await this.prisma.salesOrder.findMany({
      distinct: ['creatorId'],
      select: { creator: { select: { id: true, name: true } } },
      orderBy: { creatorId: 'asc' },
    });
    return { list: rows.map((r) => ({ id: Number(r.creator.id), name: r.creator.name })) };
  }

  async detail(id: number) {
    const row = await this.prisma.salesOrder.findUnique({
      where: { id: BigInt(id) },
      include: {
        customer: { select: { name: true } },
        creator: { select: { name: true } },
        items: {
          include: {
            product: { include: { unit: { select: { name: true } }, brand: { select: { name: true } } } },
          },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    // 已退数量（C6：原单不改状态，"本单已退 X 件"由退货单按商品聚合；仅计有效单；
    // 自定义行 productId 空——只退钱不动库存，不计件）
    const agg = await this.prisma.saleReturnItem.aggregate({
      where: {
        returnOrder: { salesOrderId: BigInt(id), status: 'completed' },
        productId: { not: null },
      },
      _sum: { qty: true },
    });
    const dto = this.toDto(row) as ReturnType<SaleService['toDto']> & {
      returnedQty: string;
      invoiceSummary: { netAmount: string; taxAmount: string; amountWithTax: string };
    };
    dto.returnedQty = qtyText(agg._sum.qty ?? '0');
    dto.invoiceSummary = this.invoiceSummaryOf(row.items, row.discountAmount);
    return dto;
  }

  /** 开票参考（2026-09-26 价税口径，纯展示派生不落库，前后端同源 money-core
   *  invoiceReference）：应收（totalAmount）即价税合计，参考回答"其中多少是税"——
   *  无优惠 = 行快照直取（Σ不含税 / Σ税额）；有优惠 = 税基按净额，优惠按行价税
   *  占比摊到行、行内倒挤，net + tax ≡ amountWithTax ≡ 应收 一分不差 */
  private invoiceSummaryOf(
    items: Array<{ amount: DecInput; taxAmount: DecInput; taxRate: { toNumber(): number } }>,
    discountAmount: DecInput,
  ): { netAmount: string; taxAmount: string; amountWithTax: string } {
    const ref = invoiceReference(
      items.map((i) => ({ amount: i.amount, taxAmount: i.taxAmount, taxRate: i.taxRate.toNumber() })),
      discountAmount,
    );
    return { netAmount: ref.net, taxAmount: ref.tax, amountWithTax: ref.gross };
  }

  /**
   * 最近成交价参考（开单单价格下拉，3.2）：客户×商品集 → 每品最近一行成交。
   * 口径与性能锚点见 sale-last-price.ts 头注释（仅 completed、明细行倒序、折后价）；
   * 格式化在服务端完成（铁律 11 / money 口径），前端纯展示。
   */
  async lastPrice(query: SaleLastPriceQuery) {
    const rows = await this.prisma.$queryRaw<
      Array<{
        product_id: bigint;
        unit_price: Prisma.Decimal;
        qty: Prisma.Decimal;
        sale_date: Date;
        order_no: string;
      }>
    >(lastPriceRowsSql(query.customerId, query.productIds));
    return {
      list: rows.map((r) => ({
        productId: Number(r.product_id),
        unitPrice: moneyText(r.unit_price.toString()),
        qty: qtyText(r.qty.toString()),
        saleDate: formatDate(r.sale_date),
        orderNo: r.order_no,
      })),
    };
  }

  // ---------------- 开单 ----------------

  async create(dto: SalesCreateDto, operator: JwtUserPayload, ip: string) {
    await assertProductsExist(
      this.prisma,
      dto.items.filter((i) => i.productId != null).map((i) => i.productId as number),
    );
    if (dto.customerId != null) await this.assertCustomerUsable(dto.customerId);
    const lines = await this.buildLines(dto.items);
    // 价税口径：应收 = Σ行(金额 + 税额) − 整单优惠（totalAmount 存含税净额）；
    // 优惠额存档；税额合计快照。无实收字段——收钱在系统外，赊账进客户往来余额
    const { gross, taxTotal } = this.computeTotals(lines);
    const { discount, net } = applyOrderDiscount(gross, dto.discountAmount);
    const totalAmount = net;

    // 单号冲突自动重试（2026-10-21 审计加固）：统一走 retryOnOrderNoConflict，
    // 10 次尝试 + 退避抖动（原实现 3 次无退避，10 并发下 7 个失败并被误报成"数据冲突"）
    const row = await retryOnOrderNoConflict(async () => {
      const created = await this.prisma.$transaction(async (tx) => {
        const orderNo = await nextOrderNo(tx, 'sales_orders', 'XS');
          const created = await tx.salesOrder.create({
            data: {
              orderNo,
              customerId: dto.customerId != null ? BigInt(dto.customerId) : null,
              status: 'completed',
              // 结算方式（2026-10-13 资金往来回归）：散客服务端钳制现结——无主之债不设
              settlement: dto.customerId == null ? 'cash' : dto.settlement,
              totalAmount,
              taxTotal,
              discountAmount: discount,
              saleDate: parseDate(dto.saleDate),
              // 不显式传 completedAt：让 DB 默认 now()（= transaction_timestamp()）与
              // created_at 取同一事务时刻，两列逐字节相等。传 JS new Date() 会早于 INSERT，
              // 产生"完成早于创建"的毫秒倒挂（2026-10-21 审计）。
              remark: dto.remark,
              creatorId: BigInt(operator.sub),
              items: {
                create: lines.map((l) => ({
                  productId: l.productId != null ? BigInt(l.productId) : null,
                  productName: l.productName ?? null,
                  unitName: l.unitName ?? null,
                  spec: l.spec ?? null,
                  brandName: l.brandName ?? null,
                  productCode: l.productCode ?? null,
                  searchText: l.searchText ?? null,
                  listPrice: l.listPrice ?? null,
                  qty: qtyText(l.qty),
                  unitPrice: moneyText(l.unitPrice),
                  discountRate: l.discountRate.toFixed(2),
                  taxRate: l.taxRate.toFixed(2),
                  amount: l.amount,
                  taxAmount: l.taxAmount,
                  remark: l.remark,
                })),
              },
            },
          });
          await this.outboundSvc.outbound(tx, Number(created.id), lines, Number(operator.sub));
          return created;
        });
      // 操作日志在事务外（重试只重放建单；日志写失败不影响主流程）
      await this.opLog.log({
        userId: BigInt(operator.sub),
        username: operator.username,
        module: LOG_MODULES.SALE,
        action: LOG_ACTIONS.SALES_CREATE,
        targetId: created.id,
        targetDesc: `销售单 ${created.orderNo}`,
        detail: { totalAmount, discountAmount: discount, lines: lines.length },
        ip,
      });
      return created;
    });
    return this.detail(Number(row.id));
  }

  // ---------------- 编辑（completed 冲正重出） ----------------

  async update(dto: SalesUpdateDto, operator: JwtUserPayload, ip: string) {
    const lines = await this.buildLines(dto.items);
    // 价税口径（2026-09-26）：与 create 同口径，含税净额为应收
    const { gross, taxTotal } = this.computeTotals(lines);
    const { discount, net } = applyOrderDiscount(gross, dto.discountAmount);
    const totalAmount = net;
    // 客户校验在事务前（retained = 沿用原单客户放行：编辑挂停用客户的历史单不被拦，与品牌同构）
    if (dto.customerId != null) {
      const before = await this.prisma.salesOrder.findUnique({
        where: { id: BigInt(dto.id) },
        select: { customerId: true },
      });
      const retained = before != null && before.customerId === BigInt(dto.customerId);
      await this.assertCustomerUsable(dto.customerId, retained);
    }

    let reversedCount = 0;
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status !== 'completed') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '仅已出库的销售单可编辑');
      }
      // 乐观锁 = version CAS（2026-10-21 审计收口）：令牌是单调自增的整型，不是秒级时间戳。
      // 旧实现比 updatedAt 的秒级渲染串——同秒两次编辑互相看不见（真库实测两次都"成功"）。
      // 行锁带来串行化，这里先比一次给出精确文案；下面的写入仍带 version 谓词做最后兜底
      //（并发者可能在本事务完成前提交，check-then-act 不能作为正确性保证，铁律 13）。
      if (locked.version !== dto.expectedVersion) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '单据已被他人修改，请刷新后重试');
      }

      // 冲正重出（reverse 回加库存后立即按新明细重出）
      const items = await tx.salesOrderItem.findMany({
        where: { salesOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      for (const i of items) {
        // 自定义行（productId 空）非库存商品，冲正不出入库
        if (i.productId == null) continue;
        await this.inventory.changeStock(tx, {
          productId: Number(i.productId),
          changeQty: i.qty,
          bizType: INVENTORY_BIZ_TYPES.REVERSE,
          bizId: dto.id,
          operatorId: Number(operator.sub),
          remark: '单据修改冲正重出',
        });
      }
      reversedCount = items.length;

      await tx.salesOrderItem.deleteMany({ where: { salesOrderId: BigInt(dto.id) } });
      // 写入仍带 version 谓词（CAS）+ 自增：谓词不命中 = 并发者已改过 → P2025 → guardDb 翻译。
      // 行锁已串行化本路径，此处是纵深防御，不是唯一防线。
      await guardDb(
        () =>
          tx.salesOrder.update({
            where: { id: BigInt(dto.id), version: dto.expectedVersion },
            data: {
              customerId: dto.customerId != null ? BigInt(dto.customerId) : null,
              // 结算方式可编辑纠错（事实修正）；散客钳制现结
              settlement: dto.customerId == null ? 'cash' : dto.settlement,
              totalAmount,
              taxTotal,
              discountAmount: discount,
              saleDate: parseDate(dto.saleDate),
              remark: dto.remark,
              // 编辑重出复位打印状态（2026-10-07）：单据内容已变，旧送货单作废需重打
              printed: false,
              version: { increment: 1 },
              items: {
                create: lines.map((l) => ({
                  productId: l.productId != null ? BigInt(l.productId) : null,
                  productName: l.productName ?? null,
                  unitName: l.unitName ?? null,
                  spec: l.spec ?? null,
                  brandName: l.brandName ?? null,
                  productCode: l.productCode ?? null,
                  searchText: l.searchText ?? null,
                  listPrice: l.listPrice ?? null,
                  qty: qtyText(l.qty),
                  unitPrice: moneyText(l.unitPrice),
                  discountRate: l.discountRate.toFixed(2),
                  taxRate: l.taxRate.toFixed(2),
                  amount: l.amount,
                  taxAmount: l.taxAmount,
                  remark: l.remark,
                })),
              },
            },
          }),
        {
          context: 'salesUpdate',
          notFound: { code: ERR.ORDER.NOT_EDITABLE, message: '单据已被他人修改，请刷新后重试' },
        },
      );

      // 冲正后按新明细立即重新出库
      await this.outboundSvc.outbound(tx, dto.id, lines, Number(operator.sub));
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_UPDATE,
      targetId: BigInt(dto.id),
      targetDesc: `销售单 ${dto.id}`,
      detail: { totalAmount, lines: lines.length, reversedLines: reversedCount },
      ip,
    });
    return this.detail(dto.id);
  }

  // ---------------- 作废（管理员） ----------------

  async cancel(dto: SalesCancelDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status !== 'completed') {
        throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该销售单已作废');
      }
      // 作废是按原明细全量 reverse 回增——已被退货单回增过的部分会二次回增（账实
      // 漂移），且留下有效退货单引用已作废原单的悬空引用。与"退货挂作废原单硬拦"
      // 对称：先作废退货单（管理员可作废，留痕），冲正链才闭合（2026-10-13）
      const linkedReturns = await tx.saleReturnOrder.findMany({
        where: { salesOrderId: BigInt(dto.id), status: 'completed' },
        select: { returnNo: true },
        orderBy: { id: 'asc' },
      });
      if (linkedReturns.length > 0) {
        const heads = linkedReturns.map((r) => r.returnNo).slice(0, 3).join('、');
        const more = linkedReturns.length > 3 ? ` 等 ${linkedReturns.length} 张` : '';
        throw new BizException(
          ERR.ORDER.NOT_CANCELLABLE,
          `该销售单已有有效退货单（${heads}${more}），请先作废退货单`,
        );
      }
      const items = await tx.salesOrderItem.findMany({
        where: { salesOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      for (const i of items) {
        // 自定义行（productId 空）非库存商品，作废回滚不出入库
        if (i.productId == null) continue;
        await this.inventory.changeStock(tx, {
          productId: Number(i.productId),
          changeQty: i.qty,
          bizType: INVENTORY_BIZ_TYPES.REVERSE,
          bizId: dto.id,
          operatorId: Number(operator.sub),
          remark: '销售单作废回滚',
        });
      }
      // 作废也推进 version（2026-10-21 审计补口，与 purchase/return/payment 同口径）：
      // 本路径有 FOR UPDATE 串行化，但 version 是跨路径的统一并发令牌——开票标记、
      // 编辑都持它做 CAS，作废若不推进，其他路径的令牌就会在"单据已被作废"之后仍然有效。
      await guardDb(
        () =>
          tx.salesOrder.update({
            where: { id: BigInt(dto.id), version: locked.version },
            data: {
              status: 'cancelled',
              cancelReason: dto.cancelReason,
              cancelledBy: BigInt(operator.sub),
              cancelledAt: new Date(),
              version: { increment: 1 },
            },
          }),
        {
          context: 'salesCancel',
          notFound: { code: ERR.ORDER.NOT_CANCELLABLE, message: '单据已被他人修改，请刷新后重试' },
        },
      );
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_CANCEL,
      targetId: BigInt(dto.id),
      targetDesc: `销售单 ${dto.id}`,
      detail: { cancelReason: dto.cancelReason },
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 开票补录 / 开票清单（C8） ----------------

  /** 开票标记（2026-10-08 标记终版）：一个布尔位即全部——点即生效，无弹窗无确认
   *  （布尔位不值得对话框）。内部存储复用 invoice_type（none ↔ general，零迁移，
   *  历史有号单天然已开）；号码/日期不再维护（老数据 DB 封存）；不动单据其余内容、
   *  不冲正不重出（与金额链完全解耦）；乐观锁与编辑同款（B3） */
  async invoiceUpdate(dto: SalesInvoiceUpdateDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status === 'cancelled') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的销售单不可标记开票');
      }
      // 乐观锁 = version CAS（2026-10-21 审计收口，与编辑同口径）
      if (locked.version !== dto.expectedVersion) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '单据已被他人修改，请刷新后重试');
      }
      await guardDb(
        () =>
          tx.salesOrder.update({
            where: { id: BigInt(dto.id), version: dto.expectedVersion },
            data: {
              invoiceType: dto.invoiced ? 'general' : 'none',
              invoiceNo: null,
              invoiceDate: null,
              version: { increment: 1 },
            },
          }),
        {
          context: 'salesInvoiceUpdate',
          notFound: { code: ERR.ORDER.NOT_EDITABLE, message: '单据已被他人修改，请刷新后重试' },
        },
      );
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_UPDATE,
      targetId: BigInt(dto.id),
      targetDesc: `销售单 ${dto.id} ${dto.invoiced ? '标记已开票' : '取消开票标记'}`,
      detail: { invoiced: dto.invoiced },
      ip,
    });
    return this.detail(dto.id);
  }

  /** 标记已打印（2026-10-07）：打印动作回写（C-Lodop 成功与降级开打印页均记——浏览器打印
   *  无回执，按意图口径）；幂等（重复标记恒 true，不再记操作日志）；作废单不可标记。
   *  单布尔位无并发危害（check-then-act 窗口内最坏情况 = 已作废单被标 true，展示位失真
   *  无业务后果），不引事务锁 */
  async markPrinted(id: number) {
    const row = await this.prisma.salesOrder.findUnique({
      where: { id: BigInt(id) },
      include: { customer: { select: { name: true } }, creator: { select: { name: true } } },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    if (row.status === 'cancelled') {
      throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的销售单不可标记打印');
    }
    if (!row.printed) {
      await this.prisma.salesOrder.update({
        where: { id: BigInt(id) },
        data: { printed: true },
      });
    }
    return this.headDto({ ...row, printed: true });
  }

  /** 开票清单（C8）：服务端组交接文本发会计——抬头四要素（客户档案）+ 明细行净额折算
   *  （整单优惠按行价税占比摊、行内倒挤，与 detail invoiceSummary 同源）+ 合计核对行。
   *  格式化在服务端完成（铁律 11 同哲学），前端只负责复制粘贴；税额 0 行税率显示 0% */
  async invoiceSheet(id: number) {
    const row = await this.prisma.salesOrder.findUnique({
      where: { id: BigInt(id) },
      include: {
        customer: { select: { name: true, taxNo: true, address: true, bankName: true, bankAccount: true } },
        items: { include: { product: { select: { name: true } } }, orderBy: { id: 'asc' } },
      },
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    const ref = invoiceReference(
      row.items.map((i) => ({ amount: i.amount, taxAmount: i.taxAmount, taxRate: i.taxRate.toNumber() })),
      row.discountAmount,
    );
    const c = row.customer;
    const detailLines = row.items.map((i, idx) => {
      const name = i.productId != null ? (i.product?.name ?? '') : (i.productName ?? '');
      const l = ref.lines[idx]!;
      const qty = String(Number(i.qty.toString())); // canonical 两位 → 最简（20.00 → 20）
      return `${idx + 1}. ${name} ×${qty}  金额 ${l.net}  税率 ${i.taxRate.toNumber()}%  税额 ${l.tax}`;
    });
    const hasDiscount = dec(row.discountAmount).gt(0);
    const text = [
      `【开票清单】${row.orderNo} · ${formatDate(row.saleDate)}`,
      `抬头：${c?.name ?? '散客'}`,
      `税号：${c?.taxNo ?? '—'}`,
      `地址：${c?.address ?? '—'}`,
      `开户行：${c?.bankName ?? '—'}  账号：${c?.bankAccount ?? '—'}`,
      '',
      '明细：',
      ...detailLines,
      '',
      `合计：不含税 ${ref.net} + 税额 ${ref.tax} = 价税合计 ${ref.gross}${hasDiscount ? '（整单优惠已按净额折算）' : ''}`,
    ].join('\n');
    return { text };
  }

  // ---------------- 私有 ----------------

  /** 客户引用校验（开单/编辑，2026-09-24）：不存在直接 409；停用仅拦"新引用/换绑"——
   *  retained = 沿用原单客户放行（编辑挂停用客户的历史单不被拦，历史引用不受影响，与品牌同构） */
  private async assertCustomerUsable(customerId: number, retained = false): Promise<void> {
    const c = await this.prisma.customer.findUnique({
      where: { id: BigInt(customerId) },
      select: { id: true, status: true },
    });
    if (!c) {
      throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除，请重新选择');
    }
    if (c.status === 'disabled' && !retained) {
      throw new BizException(ERR.PARTNER.CUSTOMER_DISABLED, '该客户已停用，请启用后再开单');
    }
  }

  /** 事务内行锁销售单（含并发令牌 version：锁内比对是快路径，写入仍走 CAS 兜底） */
  private async lockOrder(
    tx: Tx,
    id: number,
  ): Promise<{
    status: string;
    orderNo: string;
    customerId: bigint | null;
    saleDate: Date;
    version: number;
  }> {
    const rows = await tx.$queryRaw<
      Array<{
        status: string;
        order_no: string;
        customer_id: bigint | null;
        sale_date: Date;
        version: number;
      }>
    >`
      SELECT status::text AS status, order_no, customer_id, sale_date, version
      FROM sales_orders WHERE id = ${BigInt(id)} FOR UPDATE
    `;
    if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '销售单不存在或已被删除');
    const r = rows[0];
    return {
      status: r.status,
      orderNo: r.order_no,
      customerId: r.customer_id,
      saleDate: r.sale_date,
      version: r.version,
    };
  }

  /** 折算行金额与税额（money.md：行金额唯一取整点；税额 = round2(金额 × 税率/100)，
   *  计算收口服务端算落库，前端只传税率）。qty/unitPrice 为契约 canonical 文本，出口
   *  SaleOutboundLine 金额字段均为 canonical 文本。自定义行（productId 空）：非库存
   *  商品——名称必填（服务端校验），不出库不扣库存不记成本，名称/单位快照落库 */  private async buildLines(
    items: Array<{
      productId: number | null;
      name: string | null;
      unit: string | null;
      spec: string | null;
      qty: string;
      unitPrice: string;
      discountRate: number;
      taxRate: number;
      remark: string | null;
    }>,
  ): Promise<SaleOutboundLine[]> {
    const standard = items.filter((i) => i.productId != null);
    assertNoDuplicateProductIds(standard.map((i) => i.productId as number));
    const products = await this.prisma.product.findMany({
      where: { id: { in: standard.map((i) => BigInt(i.productId as number)) } },
      select: {
        id: true,
        name: true,
        salePrice: true,
        spec: true,
        code: true,
        aliases: true,
        brand: { select: { name: true } },
        unit: { select: { name: true } },
      },
    });
    const byId = new Map(products.map((p) => [Number(p.id), p]));
    return items.map((i) => {
      const amount = lineAmount(i.unitPrice, i.qty);
      const taxAmount = moneyText(taxOf(amount, i.taxRate));
      if (i.productId == null) {
        const name = (i.name ?? '').trim();
        if (name === '') throw new BizException(ERR.VALIDATION.FAILED, '自定义商品需填写名称');
        const unitName = (i.unit ?? '').trim() || null;
        const spec = (i.spec ?? '').trim() || null;
        return {
          productId: null,
          productName: name,
          unitName,
          spec,
          brandName: null,
          productCode: null,
          // 行级搜索快照：手打名/规格/单位 + 首字母（品牌词打进名称即可搜，2026-10-08 定稿）
          searchText: buildItemSearchText({ name, spec, unit: unitName }),
          listPrice: null,
          qty: i.qty,
          unitPrice: i.unitPrice,
          discountRate: i.discountRate,
          taxRate: i.taxRate,
          amount: moneyText(amount),
          taxAmount,
          remark: i.remark,
        };
      }
      const p = byId.get(i.productId);
      if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${i.productId} 不存在`);
      // 商品身份快照（2026-10-06 定稿：名称+规格=完整商品）——行创建时点定格，档案后改
      // 不影响历史单；改单重建行时随 list_price 同步刷新
      return {
        productId: i.productId,
        productName: p.name,
        unitName: p.unit?.name ?? null,
        spec: p.spec,
        brandName: p.brand?.name ?? null,
        productCode: p.code,
        // 行级搜索快照（2026-10-08）：当时的 名/码/规格/品牌/别名/单位 + 首字母，与身份
        // 快照同点定格（冻结派生，档案后改不回填）；改单重建行时同步刷新
        searchText: buildItemSearchText({
          name: p.name,
          code: p.code,
          spec: p.spec,
          brandName: p.brand?.name ?? null,
          aliases: splitAliasText(p.aliases),
          unit: p.unit?.name ?? null,
        }),
        listPrice: moneyText(p.salePrice),
        qty: i.qty,
        unitPrice: i.unitPrice,
        discountRate: i.discountRate,
        taxRate: i.taxRate,
        amount: moneyText(amount),
        taxAmount,
        remark: i.remark,
      };
    });
  }

  /** 单头合计（价税口径，2026-09-26）：折前价税合计 = Σ行(金额 + 税额)（两位精确加法）；
   *  应收 = 折前价税合计 − 整单优惠；taxTotal = Σ行税额快照（表头冗余，可由明细重算校验） */
  private computeTotals(lines: SaleOutboundLine[]): { gross: string; taxTotal: string } {
    return {
      gross: moneyText(add(...lines.map((l) => add(l.amount, l.taxAmount)))),
      taxTotal: moneyText(add(...lines.map((l) => l.taxAmount))),
    };
  }

  /** 单头 DTO（列表与详情共用，操作位服务端算好供前端显隐） */
  private headDto(r: {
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
  }) {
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

  private toDto(
    row: Prisma.SalesOrderGetPayload<{
      include: {
        customer: { select: { name: true } };
        creator: { select: { name: true } };
        items: {
          include: {
            product: {
              include: { unit: { select: { name: true } }, brand: { select: { name: true } } },
            },
          };
        };
      };
    }>,
  ) {
    return {
      ...this.headDto(row),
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
}

