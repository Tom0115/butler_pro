import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import {
  CUSTOMER_STATUS,
  ERR,
  INVENTORY_BIZ_TYPES,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  SalesCancelDto,
  SalesCreateDto,
  SalesInvoiceUpdateDto,
  SalesUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { nextOrderNo } from '../../../common/utils/order-no.js';
import { lineAmount, taxOf, moneyText } from '../../../common/utils/money.js';
import { parseDate } from '../../../common/utils/date.js';
import { assertNoDuplicateProductIds } from '../../../common/utils/order-items.js';
import { assertProductsExist, PRODUCT_DELETED_ON_WRITE } from '../../../common/utils/product-assert.js';
import { buildItemSearchText, splitAliasText } from '../../../common/utils/search-text.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { SaleOutboundService, type SaleOutboundLine } from './sale-outbound.service.js';
import { applyOrderDiscount } from '../rules/sale-discount.rules.js';
import { saleHeadDto } from './sale-dto.js';
import { saleItemCreateData, computeSaleTotals } from '../rules/sale-items.js';
import { SaleQueryService } from './sale-query.service.js';
import { type JwtUserPayload } from '../../auth/auth.decorators.js';
import { applyStatementBudget, businessTxOptions } from '../../../common/db/statement-budget.js';

// 销售模块（REQUIREMENTS 3.2 / 5.2 / 规则 C 组）——写路径：开单即出库（C1）——提交 = 单事务 锁单出号 → 逐商品（id 序）changeStock 扣库存（sale_out；库存允许为负不拦截，见 C2），状态机仅 已出库/已作废 两态；结算分现结/赊账（settlement），销售只记应收金额，赊账进客户往来余额（见 fund）；编辑 completed 自动冲正重出（reverse 回加库存 → 按新明细立即重出）；作废整单回滚库存（operation_logs 留痕，铁律 10）；查询侧（列表/详情/选项/最近价/开票清单）在 SaleQueryService。

type Tx = Prisma.TransactionClient;

@Injectable()
export class SaleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly outboundSvc: SaleOutboundService,
    private readonly querySvc: SaleQueryService,
  ) {}

  // ---------------- 开单 ----------------

  async create(dto: SalesCreateDto, operator: JwtUserPayload, ip: string) {
    await assertProductsExist(
      this.prisma,
      dto.items.filter((i) => i.productId != null).map((i) => i.productId as number),
    );
    if (dto.customerId != null) await this.assertCustomerUsable(dto.customerId);
    const lines = await this.buildLines(dto.items);
    // 价税口径：应收 = Σ行(金额 + 税额) − 整单优惠（totalAmount 存含税净额）；优惠额存档；税额合计快照；无实收字段——收钱在系统外，赊账进客户往来余额
    const { gross, taxTotal } = computeSaleTotals(lines);
    const { discount, net } = applyOrderDiscount(gross, dto.discountAmount);
    const totalAmount = net;

    // 单号：计数器原子取号，**必须在事务外取**——计数器行锁会持有到事务提交，放进事务内会让同一天的开单全部串行化（实测 20 并发：事务内 851ms vs 事务外 44ms）；代价是业务回滚时该号作废（允许跳号）。
    const orderNo = await nextOrderNo(this.prisma, 'sales_orders');

    // guardDb 包整段事务（2026-11-04 审查 F4）：预检（assertProductsExist）到写明细之间商品可能被删，
    // 那时 FK RESTRICT 抛 P2003，不映射就是一发 500「系统繁忙」；文案单源在 PRODUCT_DELETED_ON_WRITE
    const created = await guardDb(
      () =>
        this.prisma.$transaction(async (tx) => {
          await applyStatementBudget(tx);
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
              // 不显式传 completedAt：让 DB 默认 now()（= transaction_timestamp()）与 created_at 取同一事务时刻，两列逐字节相等；传 JS new Date() 会早于 INSERT，产生「完成早于创建」的毫秒倒挂。
              remark: dto.remark,
              creatorId: BigInt(operator.sub),
              items: {
                create: lines.map(saleItemCreateData),
              },
            },
          });
          await this.outboundSvc.outbound(tx, Number(created.id), lines, Number(operator.sub));
          return created;
        }, businessTxOptions()),
      { fk: PRODUCT_DELETED_ON_WRITE, context: 'salesCreate' },
    );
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
    return this.querySvc.detail(Number(created.id));
  }

  // ---------------- 编辑（completed 冲正重出） ----------------

  async update(dto: SalesUpdateDto, operator: JwtUserPayload, ip: string) {
    const lines = await this.buildLines(dto.items);
    // 价税口径（2026-09-26）：与 create 同口径，含税净额为应收
    const { gross, taxTotal } = computeSaleTotals(lines);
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
      await applyStatementBudget(tx);
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status !== 'completed') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '仅已出库的销售单可编辑');
      }
      // 乐观锁 = version CAS：令牌是单调自增整型，不是秒级时间戳（旧实现比 updatedAt 的秒级渲染串，同秒两次编辑互相看不见，真库实测两次都「成功」）；行锁已串行化本路径，这里先比一次给出精确文案，下面写入仍带 version 谓词兜底（check-then-act 不能当正确性保证，铁律 13）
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
          bizType: INVENTORY_BIZ_TYPES.REVERSE_SALE,
          bizId: dto.id,
          operatorId: Number(operator.sub),
          remark: '单据修改冲正重出',
        });
      }
      reversedCount = items.length;

      await tx.salesOrderItem.deleteMany({ where: { salesOrderId: BigInt(dto.id) } });
      // 写入仍带 version 谓词（CAS）+ 自增：谓词不命中 = 并发者已改过 → P2025 → guardDb 翻译；行锁已串行化本路径，此处是纵深防御，不是唯一防线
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
                create: lines.map(saleItemCreateData),
              },
            },
          }),
        {
          context: 'salesUpdate',
          notFound: { code: ERR.ORDER.NOT_EDITABLE, message: '单据已被他人修改，请刷新后重试' },
        },
      );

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
    return this.querySvc.detail(dto.id);
  }

  // ---------------- 作废（管理员） ----------------

  async cancel(dto: SalesCancelDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      await applyStatementBudget(tx);
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status !== 'completed') {
        throw new BizException(ERR.ORDER.NOT_CANCELLABLE, '该销售单已作废');
      }
      // 作废按原明细全量 reverse 回增——已被退货单回增过的部分会二次回增（账实漂移），且留下有效退货单引用已作废原单的悬空引用；与「退货挂作废原单硬拦」对称：先作废退货单（管理员可作废、留痕），冲正链才闭合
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
          bizType: INVENTORY_BIZ_TYPES.REVERSE_SALE,
          bizId: dto.id,
          operatorId: Number(operator.sub),
          remark: '销售单作废回滚',
        });
      }
      // 作废也推进 version（与 purchase/return/payment 同口径）：本路径有 FOR UPDATE 串行化，但 version 是跨路径的统一并发令牌——开票标记、编辑都持它做 CAS，作废若不推进，其他路径的令牌会在「单据已被作废」之后仍然有效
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

  // ---------------- 开票补录 / 打印回写（C8） ----------------

  // 开票标记：一个布尔位即全部——点即生效，无弹窗无确认（布尔位不值得对话框）；内部存储复用 invoice_type（none ↔ general，零迁移，历史有号单天然已开），号码/日期不再维护（老数据 DB 封存）；不动单据其余内容、不冲正不重出（与金额链完全解耦）；乐观锁与编辑同款（B3）
  async invoiceUpdate(dto: SalesInvoiceUpdateDto, operator: JwtUserPayload, ip: string) {
    await this.prisma.$transaction(async (tx) => {
      await applyStatementBudget(tx);
      const locked = await this.lockOrder(tx, dto.id);
      if (locked.status === 'cancelled') {
        throw new BizException(ERR.ORDER.NOT_EDITABLE, '已作废的销售单不可标记开票');
      }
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
    return this.querySvc.detail(dto.id);
  }

  // 标记已打印：打印动作回写（C-Lodop 成功与降级开打印页均记——浏览器打印无回执，按意图口径）；幂等（重复标记恒 true，不再记操作日志）；作废单不可标记；单布尔位无并发危害（check-then-act 窗口内最坏 = 已作废单被标 true，展示位失真无业务后果），不引事务锁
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
    return saleHeadDto({ ...row, printed: true });
  }

  // ---------------- 私有 ----------------

  // 客户引用校验（开单/编辑）：不存在直接 409；停用仅拦「新引用/换绑」——retained = 沿用原单客户放行（编辑挂停用客户的历史单不被拦，历史引用不受影响，与品牌同构）
  private async assertCustomerUsable(customerId: number, retained = false): Promise<void> {
    const c = await this.prisma.customer.findUnique({
      where: { id: BigInt(customerId) },
      select: { id: true, status: true },
    });
    if (!c) {
      throw new BizException(ERR.CUSTOMER.NOT_FOUND, '客户不存在或已被删除，请重新选择');
    }
    if (c.status === CUSTOMER_STATUS.DISABLED && !retained) {
      throw new BizException(ERR.CUSTOMER.DISABLED, '该客户已停用，请启用后再开单');
    }
  }

  // 事务内行锁销售单（含并发令牌 version：锁内比对是快路径，写入仍走 CAS 兜底）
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

  // 折算行金额与税额（money.md：行金额唯一取整点；税额 = round2(金额 × 税率/100)，服务端算落库、前端只传税率）；qty/unitPrice 是契约 canonical 文本，出口 SaleOutboundLine 金额字段均为 canonical 文本；自定义行（productId 空）是非库存商品——名称必填（服务端校验），不出库、不扣库存、不记成本，名称/单位快照落库
  private async buildLines(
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
        purchasePrice: true,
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
          purchasePrice: null,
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
      // 商品身份快照（名称 + 规格 = 完整商品）：行创建时点定格，档案后改不影响历史单；改单重建行时随 list_price 同步刷新
      return {
        productId: i.productId,
        productName: p.name,
        unitName: p.unit?.name ?? null,
        spec: p.spec,
        brandName: p.brand?.name ?? null,
        productCode: p.code,
        // 行级搜索快照：当时的 名/码/规格/品牌/别名/单位 + 首字母，与身份快照同点定格（冻结派生，档案后改不回填）；改单重建行时同步刷新
        searchText: buildItemSearchText({
          name: p.name,
          code: p.code,
          spec: p.spec,
          brandName: p.brand?.name ?? null,
          aliases: splitAliasText(p.aliases),
          unit: p.unit?.name ?? null,
        }),
        listPrice: moneyText(p.salePrice),
        // 进货价快照（2026-11-02）：与 list_price 同点定格，供编辑态"低于进货价"警示；档案未填则为 null
        purchasePrice: p.purchasePrice != null ? moneyText(p.purchasePrice) : null,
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
}
