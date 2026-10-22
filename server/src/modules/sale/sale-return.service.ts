import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
  SALES_ORDER_STATUS,
} from '@butler/api-contracts';
import type {
  SaleReturnCancelDto,
  SaleReturnCreateDto,
  SaleReturnItemInput,
  SaleReturnListQuery,
  SaleReturnUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { assertProductsExist } from '../../common/utils/product-assert.js';
import { buildItemSearchText, splitAliasText, splitKeywords } from '../../common/utils/search-text.js';
import { nextOrderNo } from '../../common/utils/order-no.js';
import { add, lineAmount, taxOf, neg, dec, moneyText, qtyText } from '../../common/utils/money.js';
import { formatDateTime, formatDate, parseDate } from '../../common/utils/date.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 销售退货（REQUIREMENTS 3.2 / 5.2 / C5；灵活退货模型，列表对齐销售）：
 * - 退货单是完全独立单据：原单关联纯辅助（带数快捷方式），原售/已退余量不再是硬拦截——
 *   首提超退返回 RETURN_QTY_EXCEEDED 业务码，前端确认后带 confirmOverReturn 重提放行，
 *   操作日志留痕"超额退货"。依据：库存 = Σ流水 与 退款 = Σ行金额 两条守恒律都不依赖
 *   原单（退了就是事实，账跟着事实走）；原单行 FOR UPDATE 锁随硬拦一并取消
 *   （B7：无硬拦即无 check-then-act 需要锁防线）
 * - 无单退货不限管理员（sale.pos 即开）；原单已作废仍硬拦（挂作废单无业务语义）
 * - 明细支持自定义行（productId 空 + 手打名称）：只退钱、不产生库存流水，与销售自定义行
 *   对称；作废/编辑冲正时自定义行跳过库存出入
 * - 编辑（2026-10-10 对齐销售单，铁律 10）：未作废随时可改，单事务冲正重出——原标准行
 *   reverse 扣回 → 重建明细（快照/searchText 重新定格）→ 新标准行 sale_return 回增；
 *   printed 复位；乐观锁 = version CAS（B3）；超退提示的已退剔除本单自身旧明细
 * - 整单全文检索（对齐销售列表）：空格分词多词 AND，每词命中单头或明细行（行级
 *   searchText 当时形态 + 档案 searchText 现在形态含拼音），两段式反查吃 trgm GIN
 * - 单事务：建单/编辑 + 逐品回库存（商品 id 序防死锁）；原销售单不改状态，"本单已退
 *   X 件"由本表按商品聚合（自定义行不计件）
 * - 退款在系统外完成，系统只记金额（结算方式取 settlement，赊账计客户往来余额）
 * - 字段对齐销售单（2026-10-09）：returnDate 业务日期可补录、printed 凭证打印状态、
 *   明细商品身份快照（行创建时点定格，档案改名不回填）
 */

const returnInclude = {
  salesOrder: { select: { orderNo: true } },
  customer: { select: { name: true } },
  operator: { select: { name: true } },
  items: {
    include: {
      // 档案回退值（存量空快照行的展示兜底）：快照优先，档案兜底在 toDto 解析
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

type ReturnRow = Prisma.SaleReturnOrderGetPayload<{ include: typeof returnInclude }>;

/** 退货行（create/update 单源构建产物；金额/税额/数量/单价为 canonical 两位文本） */
interface ReturnLine {
  /** null = 自定义行（非库存商品，只退钱不动库存） */
  productId: number | null;
  productName: string;
  productCode: string | null;
  brandName: string | null;
  spec: string | null;
  unitName: string | null;
  /** 行级聚合搜索快照（行创建时点定格，冻结派生） */
  searchText: string;
  qty: string;
  /** 折后退回单价（面价×折扣率的结果，最终退回口径） */
  unitPrice: string;
  /** 折扣率存档（计算器结构对齐销售明细，默认 100 = 无折扣） */
  discountRate: string;
  taxRate: string;
  amount: string;
  taxAmount: string;
  /** 行备注（对齐销售明细行备注） */
  remark: string | null;
}

@Injectable()
export class SaleReturnService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: SaleReturnListQuery) {
    // salesOrderId 精确（超退追溯）+ 折叠区结构化筛选（客户精确/经办人/打印状态）——AND
    // 组合；退货日期窗（YYYY-MM-DD 闭区间，returnDate 是 @db.Date 纯日期列与销售
    // saleDate 同口径，无时分秒边界问题）
    const returnDateRange = {
      ...(query.dateFrom ? { gte: parseDate(query.dateFrom) } : {}),
      ...(query.dateTo ? { lte: parseDate(query.dateTo) } : {}),
    };
    const base = {
      ...(query.salesOrderId != null ? { salesOrderId: BigInt(query.salesOrderId) } : {}),
      ...(query.customerId != null ? { customerId: BigInt(query.customerId) } : {}),
      ...(query.operatorId != null ? { operatorId: BigInt(query.operatorId) } : {}),
      ...(query.printed != null ? { printed: query.printed } : {}),
      ...(query.hideCancelled ? { status: { not: 'cancelled' as const } } : {}),
      ...(Object.keys(returnDateRange).length > 0 ? { returnDate: returnDateRange } : {}),
    };
    // 整单全文检索（2026-10-10 对齐销售列表）：空格分词多词 AND，每词命中 = 单头
    //（退货单号/客户/原销售单号）OR 明细（行级 searchText 当时形态 + 档案 searchText
    // 现在形态，含拼音首字母）——同单全词满足（跨词可跨行）。明细维度走两段式反查拿
    // 词命中单 id 集（IN 形状吃 trgm GIN）；极宽词降级 Prisma some 形状（慢而正确）
    let where: Prisma.SaleReturnOrderWhereInput = base;
    const words = query.keyword?.trim() ? splitKeywords(query.keyword) : [];
    if (words.length > 0) {
      const perWord = await Promise.all(
        words.map(async (w) => {
          const headerArm: Prisma.SaleReturnOrderWhereInput = {
            OR: [
              // 词经 splitKeywords 已统一小写，单头字段存原大小写（TH…）——contains
              // 必须 insensitive（形态归一后的跨形态比较要显式声明，坑 55 同族）
              { returnNo: { contains: w, mode: 'insensitive' } },
              { customer: { name: { contains: w, mode: 'insensitive' } } },
              { salesOrder: { orderNo: { contains: w, mode: 'insensitive' } } },
            ],
          };
          const ids = await this.productReturnIds([w]);
          const itemArm: Prisma.SaleReturnOrderWhereInput =
            ids === null ? this.productFallbackWhere([w]) : { id: { in: ids } };
          return { OR: [headerArm, itemArm] } satisfies Prisma.SaleReturnOrderWhereInput;
        }),
      );
      where = { AND: [base, ...perWord] };
    }
    const [rows, total, agg] = await Promise.all([
      this.prisma.saleReturnOrder.findMany({
        where,
        include: returnInclude,
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.saleReturnOrder.count({ where }),
      // 表尾合计（当前筛选全量，非当前页）：单数 / 退款金额
      this.prisma.saleReturnOrder.aggregate({ where, _sum: { returnAmount: true } }),
    ]);
    return {
      list: rows.map((r) => this.toDto(r)),
      total,
      totals: [
        { label: '单数', value: String(total) },
        { label: '退款金额', value: moneyText(agg._sum.returnAmount ?? '0') },
      ],
    };
  }

  /** 商品关键词反查（两段式第一段，与销售列表同构）：INTERSECT(每词 UNION(行级支,
   *  档案支))——每支单字段 LIKE 才能吃 trgm GIN。命中语义"同单包含全部词"；返回
   *  null = 命中单过多（IN 列表失真），调用方降级 */
  private async productReturnIds(words: string[]): Promise<bigint[] | null> {
    const TOO_MANY = 20000;
    const arms = words.map((w) => {
      const like = `%${w}%`;
      return Prisma.sql`(
        SELECT return_order_id FROM sale_return_items WHERE search_text LIKE ${like}
        UNION
        SELECT i.return_order_id FROM sale_return_items i
        JOIN products p ON p.id = i.product_id WHERE p.search_text LIKE ${like}
      )`;
    });
    let combined = arms[0]!;
    for (let k = 1; k < arms.length; k++) combined = Prisma.sql`${combined} INTERSECT ${arms[k]}`;
    const rows = await this.prisma.$queryRaw<{ id: bigint }[]>(
      Prisma.sql`SELECT DISTINCT return_order_id AS id FROM (${combined}) t`,
    );
    return rows.length > TOO_MANY ? null : rows.map((r) => r.id);
  }

  /** 降级路径（极宽词）：Prisma some 形状，同行逐词跨路 OR——语义与反查版一致仅收窄到
   *  同行（退化场景差异可忽略），慢而正确 */
  private productFallbackWhere(words: string[]): Prisma.SaleReturnOrderWhereInput {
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

  async detail(id: number) {
    const row = await this.prisma.saleReturnOrder.findUnique({
      where: { id: BigInt(id) },
      include: returnInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
    return this.toDto(row);
  }

  /** 退货行构建（create/update 单源，对齐销售 buildLines）：自定义行名称必填（字段级
   *  错误带 items.N 下标供前端格标记）；身份快照 + 行级 searchText 行创建时点定格
   *  （冻结派生，档案后改不回填，编辑重建行时刷新）；金额唯一取整点 lineAmount
   *  （half-up），税额 = round2(金额 × 税率) */
  private async buildReturnLines(items: SaleReturnItemInput[]): Promise<ReturnLine[]> {
    items.forEach((i, idx) => {
      if (i.productId == null && (i.name ?? '').trim() === '') {
        throw new BizException(ERR.VALIDATION.FAILED, `第 ${idx + 1} 行自定义商品名称必填`, [
          { field: `items.${idx}.name`, message: '请输入名称' },
        ]);
      }
    });
    await assertProductsExist(this.prisma, items.map((i) => i.productId));
    // 标准行档案数据源（身份快照 + searchText 共用；assertProductsExist 已保证齐全）；
    // 自定义行（productId 空）无档案，不入查询
    const stdIds = items.map((i) => i.productId).filter((v): v is number => v != null);
    const products = await this.prisma.product.findMany({
      where: { id: { in: stdIds.map((v) => BigInt(v)) } },
      select: {
        id: true,
        name: true,
        code: true,
        spec: true,
        aliases: true,
        brand: { select: { name: true } },
        unit: { select: { name: true } },
      },
    });
    const byId = new Map(products.map((p) => [Number(p.id), p]));
    return items.map((i) => {
      const amount = moneyText(lineAmount(i.unitPrice, i.qty));
      const taxAmount = moneyText(taxOf(amount, i.taxRate));
      const qty = qtyText(i.qty);
      const unitPrice = moneyText(i.unitPrice);
      const taxRate = i.taxRate.toFixed(2);
      const discountRate = i.discountRate.toFixed(2);
      if (i.productId == null) {
        const name = (i.name ?? '').trim();
        const unitName = i.unit?.trim() || null;
        const spec = i.spec?.trim() || null;
        // 行级搜索快照：手打名/规格/单位 + 首字母（品牌词打进名称即可搜，对齐销售）
        return {
          productId: null,
          productName: name,
          productCode: null,
          brandName: null,
          spec,
          unitName,
          searchText: buildItemSearchText({ name, spec, unit: unitName }),
          qty,
          unitPrice,
          discountRate,
          taxRate,
          amount,
          taxAmount,
          remark: i.remark?.trim() || null,
        };
      }
      const p = byId.get(i.productId);
      if (!p) throw new BizException(ERR.PRODUCT.NOT_FOUND, `商品 ${i.productId} 不存在`);
      return {
        productId: i.productId,
        productName: p.name,
        productCode: p.code,
        brandName: p.brand?.name ?? null,
        spec: p.spec,
        unitName: p.unit?.name ?? null,
        // 行级搜索快照（2026-10-10 对齐销售明细）：当时的 名/码/规格/品牌/别名/单位 + 首字母
        searchText: buildItemSearchText({
          name: p.name,
          code: p.code,
          spec: p.spec,
          brandName: p.brand?.name ?? null,
          aliases: splitAliasText(p.aliases),
          unit: p.unit?.name ?? null,
        }),
        qty,
        unitPrice,
        discountRate,
        taxRate,
        amount,
        taxAmount,
        remark: i.remark?.trim() || null,
      };
    });
  }

  /** 按商品合并行数量（标准行；自定义行 productId 空不入——无库存语义），Decimal 防
   *  字符串形态坑；回增/冲正循环按商品 id 序消费防死锁 */
  private mergeQtyByProduct(lines: ReturnLine[]): Map<number, ReturnType<typeof add>> {
    const m = new Map<number, ReturnType<typeof add>>();
    for (const l of lines) {
      if (l.productId == null) continue;
      m.set(l.productId, add(m.get(l.productId) ?? '0', l.qty));
    }
    return m;
  }

  async create(dto: SaleReturnCreateDto, operator: JwtUserPayload, ip: string) {
    const lines = await this.buildReturnLines(dto.items);
    const requested = this.mergeQtyByProduct(lines);
    const nameOf = new Map(
      lines.filter((l) => l.productId != null).map((l) => [l.productId as number, l.productName]),
    );
    // 退款金额（价税合计口径，2026-09-26）= Σ行(金额 + 税额)——客户付过税退回一并退
    const returnAmount = add(...lines.map((l) => add(l.amount, l.taxAmount)));

    // 超退提示（advisory，不再硬拦）：首提超退返回业务码供前端弹确认，带 confirmOverReturn
    // 重提即放行；检查在事务外（advisory 数据无需一致性快照，并发下提示过期无害——
    // 放行是用户显式意图）。原单行锁随硬拦退役（B7：无 check-then-act 正确性依赖）
    if (dto.salesOrderId != null && !dto.confirmOverReturn) {
      const overMsg = await this.overReturnSummary(dto.salesOrderId, requested, nameOf);
      if (overMsg != null) {
        throw new BizException(ERR.ORDER.RETURN_QTY_EXCEEDED, overMsg);
      }
    }

    // 单号：计数器原子取号（2026-10-21 加固）。必须在事务外——计数器行锁会持有到
    // 事务提交，放进事务内会让同一天的开单串行化。代价：业务回滚时该号作废（允许跳号）。
    const returnNo = await nextOrderNo(this.prisma, 'sale_return_orders');

    const { createdId, settlement } = await this.prisma.$transaction(async (tx) => {
          // 结算方式（2026-10-13 资金往来回归）：关联原单继承原单结算（赊账退货冲减
          // 客户往来余额）；无关联默认现结，散客钳制现结（无主之债不设）
          let settlement: 'cash' | 'credit' = dto.customerId == null ? 'cash' : dto.settlement;
          // 退货客户（2026-10-22 审计）：create 与 update 统一在此解析归属，避免
          // 「赊账销售挂到别人名下 / 散客+赊账」两类往来账错位。
          let customerId: bigint | null = dto.customerId != null ? BigInt(dto.customerId) : null;
          if (dto.salesOrderId != null) {
            // 原单存在且未作废（硬拦：挂作废单无业务语义）；普通读即可——超退已降级为提示，
            // 此处不再承担正确性防线
            const so = await tx.salesOrder.findUnique({
              where: { id: BigInt(dto.salesOrderId) },
              select: { status: true, settlement: true, customerId: true },
            });
            if (!so) {
              throw new BizException(ERR.ORDER.NOT_EDITABLE, '关联的原销售单不存在');
            }
            if (so.status === SALES_ORDER_STATUS.CANCELLED) {
              throw new BizException(ERR.ORDER.NOT_EDITABLE, '原销售单已作废，不可退货');
            }
            settlement = so.settlement;
            if (so.customerId == null) {
              // 原单是散客单：退货也只能散客 + 现结（无主之债不设）
              customerId = null;
              settlement = 'cash';
            } else if (customerId == null) {
              // 前端漏传客户：按原单客户兜底，避免赊账退货丢归属
              customerId = so.customerId;
            } else if (customerId !== so.customerId) {
              throw new BizException(
                ERR.ORDER.NOT_EDITABLE,
                '退货客户与原销售单客户不一致，请核对后重试',
              );
            }
          }
          const created = await tx.saleReturnOrder.create({
            data: {
              returnNo,
              salesOrderId: dto.salesOrderId != null ? BigInt(dto.salesOrderId) : null,
              customerId,
              status: 'completed',
              settlement,
              returnAmount: moneyText(returnAmount),
              returnDate: parseDate(dto.returnDate),
              remark: dto.remark,
              operatorId: BigInt(operator.sub),
              items: {
                create: lines.map((l) => ({
                  productId: l.productId,
                  productName: l.productName,
                  productCode: l.productCode,
                  brandName: l.brandName,
                  spec: l.spec,
                  unitName: l.unitName,
                  searchText: l.searchText,
                  qty: l.qty,
                  unitPrice: l.unitPrice,
                  // 折扣率存档（计算器结构对齐销售明细，默认 100 = 无折扣）
                  discountRate: l.discountRate,
                  amount: l.amount,
                  // 行级税率（原单带入的行继承原行、手选/自定义行默认 0）；税额服务端算
                  taxRate: l.taxRate,
                  taxAmount: l.taxAmount,
                  remark: l.remark,
                })),
              },
            },
            select: { id: true },
          });

          // 退回回库存（sale_return 流水；商品 id 序防死锁）
          const ordered = [...requested.entries()].sort((a, b) => a[0] - b[0]);
          for (const [productId, qty] of ordered) {
            await this.inventory.changeStock(tx, {
              productId,
              changeQty: qty,
              bizType: INVENTORY_BIZ_TYPES.SALE_RETURN,
              bizId: Number(created.id),
              operatorId: Number(operator.sub),
            });
          }
          return { createdId: created.id, settlement };
        });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_RETURN_CREATE,
      targetId: createdId,
      targetDesc: `退货单 ${returnNo}`,
      detail: {
        returnAmount: moneyText(returnAmount),
        returnDate: dto.returnDate,
        salesOrderId: dto.salesOrderId,
        settlement,
        // 超退放行痕迹（灵活退货模型 2026-10-10）：确认弹层后的提交恒 true
        confirmOverReturn: dto.confirmOverReturn || undefined,
      },
      ip,
    });
    return { returnNo, id: Number(createdId), settlement };
  }

  // ---------------- 编辑（2026-10-10 对齐销售单：未作废随时可改，冲正重出） ----------------

  async update(dto: SaleReturnUpdateDto, operator: JwtUserPayload, ip: string) {
    const lines = await this.buildReturnLines(dto.items);
    const requested = this.mergeQtyByProduct(lines);
    const nameOf = new Map(
      lines.filter((l) => l.productId != null).map((l) => [l.productId as number, l.productName]),
    );
    const returnAmount = add(...lines.map((l) => add(l.amount, l.taxAmount)));

    // 关联关系不随编辑变（换原单 = 作废重开，避免余量账被挪单打乱）；超退提示的"已退"
    // 剔除本单自身旧明细——旧明细即将被整体替换，不剔除会把"改自己"误判成超退
    const current = await this.prisma.saleReturnOrder.findUnique({
      where: { id: BigInt(dto.id) },
      select: { salesOrderId: true },
    });
    if (!current) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
    if (current.salesOrderId != null && !dto.confirmOverReturn) {
      const overMsg = await this.overReturnSummary(
        Number(current.salesOrderId),
        requested,
        nameOf,
        dto.id,
      );
      if (overMsg != null) {
        throw new BizException(ERR.ORDER.RETURN_QTY_EXCEEDED, overMsg);
      }
    }

    let reversedCount = 0;
    await this.prisma.$transaction(async (tx) => {
      const order = await tx.saleReturnOrder.findUnique({
        where: { id: BigInt(dto.id) },
        select: { status: true, version: true, salesOrderId: true },
      });
      if (!order) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
      if (order.status !== 'completed') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '仅已确认的退货单可编辑');
      }
      // 乐观锁 = version CAS（2026-10-21 审计收口，与销售编辑同口径）。
      // 本路径无 FOR UPDATE：快路径比对只为文案，正确性由下方 CAS 写入保证（铁律 13）。
      if (order.version !== dto.expectedVersion) {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '单据已被他人修改，请刷新后重试');
      }

      // 客户/结算归属（2026-10-22 审计）：与 create 同一规则。
      // 旧实现 update 直接用 dto.settlement——编辑一张赊账退货单时，前端若按默认值传
      // 「现结」，客户余额会被静默回补（退货不再冲减）。关联原单时一律沿用原单事实。
      let customerId: bigint | null = dto.customerId != null ? BigInt(dto.customerId) : null;
      let settlement: 'cash' | 'credit' = dto.customerId == null ? 'cash' : dto.settlement;
      if (order.salesOrderId != null) {
        const so = await tx.salesOrder.findUnique({
          where: { id: order.salesOrderId },
          select: { settlement: true, customerId: true },
        });
        if (!so) throw new BizException(ERR.ORDER.NOT_EDITABLE, '关联的原销售单不存在');
        settlement = so.settlement;
        if (so.customerId == null) {
          customerId = null;
          settlement = 'cash';
        } else if (customerId == null) {
          customerId = so.customerId;
        } else if (customerId !== so.customerId) {
          throw new BizException(
            ERR.ORDER.NOT_EDITABLE,
            '退货客户与原销售单客户不一致，请核对后重试',
          );
        }
      }

      // 冲正：原标准行 reverse 扣回（退货回增的反向）；自定义行无库存语义跳过
      const oldItems = await tx.saleReturnItem.findMany({
        where: { returnOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      for (const i of oldItems) {
        if (i.productId == null) continue;
        await this.inventory.changeStock(tx, {
          productId: Number(i.productId),
          changeQty: neg(i.qty),
          bizType: INVENTORY_BIZ_TYPES.REVERSE_RETURN,
          bizId: dto.id,
          operatorId: Number(operator.sub),
          remark: '退货单修改冲正重出',
        });
      }
      reversedCount = oldItems.filter((i) => i.productId != null).length;

      // 重建明细（身份快照 + searchText 行创建时点重新定格）并复位打印状态
      //（2026-10-07 销售同口径：单据内容已变，旧凭证作废需重打）
      await tx.saleReturnItem.deleteMany({ where: { returnOrderId: BigInt(dto.id) } });
      // CAS 写入：version 谓词不命中 = 并发者已改过 → P2025 → guardDb 翻译
      await guardDb(
        () =>
          tx.saleReturnOrder.update({
            where: { id: BigInt(dto.id), version: dto.expectedVersion },
            data: {
              customerId,
              // 结算方式：关联原单时沿用原单事实（上）；无关联时按 dto（散客钳制现结）
              settlement,
              returnAmount: moneyText(returnAmount),
              returnDate: parseDate(dto.returnDate),
              remark: dto.remark,
              printed: false,
              version: { increment: 1 },
              items: {
                create: lines.map((l) => ({
                  productId: l.productId,
                  productName: l.productName,
                  productCode: l.productCode,
                  brandName: l.brandName,
                  spec: l.spec,
                  unitName: l.unitName,
                  searchText: l.searchText,
                  qty: l.qty,
                  unitPrice: l.unitPrice,
                  // 折扣率存档（计算器结构对齐销售明细，默认 100 = 无折扣）
                  discountRate: l.discountRate,
                  amount: l.amount,
                  taxRate: l.taxRate,
                  taxAmount: l.taxAmount,
                  remark: l.remark,
                })),
              },
            },
          }),
        {
          context: 'saleReturnUpdate',
          notFound: {
            code: ERR.ORDER.NOT_EDITABLE,
            message: '单据已被他人修改，请刷新后重试',
          },
        },
      );

      // 重出：新标准行按商品 id 序回增库存（sale_return 流水）
      const ordered = [...requested.entries()].sort((a, b) => a[0] - b[0]);
      for (const [productId, qty] of ordered) {
        await this.inventory.changeStock(tx, {
          productId,
          changeQty: qty,
          bizType: INVENTORY_BIZ_TYPES.SALE_RETURN,
          bizId: dto.id,
          operatorId: Number(operator.sub),
        });
      }
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_RETURN_UPDATE,
      targetId: BigInt(dto.id),
      targetDesc: `退货单 ${dto.id}`,
      detail: {
        returnAmount: moneyText(returnAmount),
        returnDate: dto.returnDate,
        lines: lines.length,
        reversedLines: reversedCount,
        confirmOverReturn: dto.confirmOverReturn || undefined,
      },
      ip,
    });
    return this.detail(dto.id);
  }

  /** 超退提示（advisory）：返回超出余量商品的一句话摘要；null = 无超退。已退仅计
   *  completed 退货单（作废单已反向冲正不占余量）；excludeReturnOrderId 供编辑路径
   *  剔除本单自身旧明细。原单自定义行不在 sold 集合，手选同品退货按超退提示走（不硬拦） */
  private async overReturnSummary(
    salesOrderId: number,
    requested: Map<number, ReturnType<typeof add>>,
    nameOf: Map<number, string>,
    excludeReturnOrderId?: number,
  ): Promise<string | null> {
    const [soldRows, returnedRows] = await Promise.all([
      this.prisma.salesOrderItem.groupBy({
        by: ['productId'],
        where: { salesOrderId: BigInt(salesOrderId), productId: { not: null } },
        _sum: { qty: true },
      }),
      this.prisma.saleReturnItem.groupBy({
        by: ['productId'],
        where: {
          returnOrder: {
            salesOrderId: BigInt(salesOrderId),
            status: 'completed',
            ...(excludeReturnOrderId != null ? { id: { not: BigInt(excludeReturnOrderId) } } : {}),
          },
        },
        _sum: { qty: true },
      }),
    ]);
    const sold = new Map(soldRows.map((r) => [Number(r.productId), dec(r._sum.qty ?? '0')]));
    const returned = new Map(returnedRows.map((r) => [Number(r.productId), dec(r._sum.qty ?? '0')]));
    const overs: string[] = [];
    for (const [productId, qty] of requested) {
      const soldQty = sold.get(productId) ?? dec('0');
      const returnedQty = returned.get(productId) ?? dec('0');
      if (qty.gt(soldQty.minus(returnedQty))) {
        const name = nameOf.get(productId) ?? `商品 ${productId}`;
        overs.push(
          `${name}（原售 ${qtyText(soldQty)}，已退 ${qtyText(returnedQty)}，本次退 ${qtyText(qty)}）`,
        );
      }
    }
    return overs.length > 0 ? `超出可退余量：${overs.join('；')}` : null;
  }

  /** 作废（管理员）：全部退回行反向扣回（reverse 流水），状态 cancelled */
  async cancel(dto: SaleReturnCancelDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: bigint; status: string; version: number }>>`
        SELECT id, status::text AS status, version FROM sale_return_orders WHERE id = ${BigInt(dto.id)} FOR UPDATE
      `;
      if (rows.length === 0) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
      if (rows[0].status !== 'completed') {
        throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该退货单已作废');
      }
      const items = await tx.saleReturnItem.findMany({
        where: { returnOrderId: BigInt(dto.id) },
        orderBy: { productId: 'asc' },
      });
      for (const item of items) {
        if (item.productId == null) continue; // 自定义行无库存语义，作废只退回金额记账（单据状态翻转即回滚）
        await this.inventory.changeStock(tx, {
          productId: Number(item.productId),
          changeQty: neg(item.qty),
          bizType: INVENTORY_BIZ_TYPES.REVERSE_RETURN,
          bizId: dto.id,
          operatorId: Number(operator.sub),
          remark: '作废退货回滚',
        });
      }
      // 作废也要推进 version（2026-10-21 审计补口，见 purchase.cancel 同款注释）：
      // 编辑与作废并发时，编辑方 CAS 必须能感知作废；两者共用同一条 version 链。
      await guardDb(
        () =>
          tx.saleReturnOrder.update({
            where: { id: BigInt(dto.id), version: rows[0].version },
            data: {
              status: 'cancelled',
              cancelReason: dto.cancelReason,
              cancelledBy: BigInt(operator.sub),
              cancelledAt: new Date(),
              version: { increment: 1 },
            },
          }),
        {
          context: 'saleReturnCancel',
          notFound: {
            code: ERR.ORDER.NOT_CANCELLABLE,
            message: '单据已被他人修改，请刷新后重试',
          },
        },
      );
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.SALE,
      action: LOG_ACTIONS.SALES_RETURN_CANCEL,
      targetId: BigInt(dto.id),
      targetDesc: `退货单 ${dto.id}`,
      detail: { cancelReason: dto.cancelReason },
      ip,
    });
    return { success: true as const };
  }

  /** 退货经办人选项（筛选用，2026-10-09）：退货单经办人去重——数据来自单据本身，
   *  无需系统用户管理权限，且天然只列真正办过退货的人（与销售 creator-options 同模式） */
  async operatorOptions() {
    const rows = await this.prisma.saleReturnOrder.findMany({
      distinct: ['operatorId'],
      select: { operator: { select: { id: true, name: true } } },
      orderBy: { operatorId: 'asc' },
    });
    return { list: rows.map((r) => ({ id: Number(r.operator.id), name: r.operator.name })) };
  }

  /** 标记凭证已打印（2026-10-09，与销售 mark-printed 同口径）：开打印页即回写（浏览器
   *  打印无回执按意图口径）；幂等；作废单不可标记。单布尔位无并发危害（与销售同判），
   *  不引事务锁 */
  async markPrinted(id: number) {
    const row = await this.prisma.saleReturnOrder.findUnique({
      where: { id: BigInt(id) },
      include: returnInclude,
    });
    if (!row) throw new BizException(ERR.ORDER.NOT_EDITABLE, '退货单不存在或已被删除');
    if (row.status === 'cancelled') {
      throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的退货单不可标记打印');
    }
    if (!row.printed) {
      await this.prisma.saleReturnOrder.update({
        where: { id: BigInt(id) },
        data: { printed: true },
      });
    }
    return this.toDto({ ...row, printed: true });
  }

  private toDto(row: ReturnRow) {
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
}


