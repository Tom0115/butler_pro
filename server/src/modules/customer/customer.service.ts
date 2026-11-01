import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  CUSTOMER_STATUS,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  CustomerBatchDeleteResult,
  CustomerBatchIdsDto,
  CustomerBatchStatusDto,
  CustomerDto,
  CustomerEnsureDto,
  CustomerEnsureResult,
  CustomerListQuery,
  CustomerSaveDto,
  CustomerUpdateDto,
} from '@butler/api-contracts';
import { CUSTOMER_STATUS_NAMES } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { FundLedgerService } from '../fund/fund-ledger.service.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../common/prisma/prisma-codes.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { formatDateTime, formatDate } from '../../common/utils/date.js';
import { moneyText } from '../../common/utils/money.js';
import { type KeywordUnit, planKeyword, unitNeedles } from '../../common/utils/brand-keyword.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 客户 CRUD（REQUIREMENTS 5.7）。
 * 名称唯一由 DB unique + guardDb 兜底（规则 B7）；删除引用保护见各方法注释。
 * 无供应商表；余额/账龄/对账单归资金域（fund 模块）。
 */

@Injectable()
export class CustomerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly fundLedger: FundLedgerService,
  ) {}

  // ---------------- 客户 ----------------

  /** 客户列表：关键词/状态走 SQL，标准分页；
   *  「有欠款」筛选（2026-10-13 资金往来回归）= 余额（赊账应收−退货−收款）> 0 的客户；
   *  行余额经 fund.balancesOf 批量推导（零存储，详见 fund-aggregates.ts） */
  async customerList(query: CustomerListQuery) {
    const hasDebt = query.hasDebt === true;
    const debtIds = hasDebt ? await this.fundLedger.debtCustomerIds() : null;
    const base: Prisma.CustomerWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(debtIds ? { id: { in: debtIds.map((v) => BigInt(v)) } } : {}),
    };
    // 全文检索（2026-11-01 两阶段，与商品/库存/销售/退货同一口径）：先按"段"精确匹配——
    // `k-1` 只认整段命中，不拆成 k 和 1；精确阶段零命中才退回空格分词宽松匹配（保召回）。
    const keyword = query.keyword?.trim() ?? '';
    if (!keyword) return this.customerPage(base, query, []);
    const plan = planKeyword(keyword);
    if (plan.precise.length > 0) {
      const precise = await this.customerPage(base, query, plan.precise);
      if (precise.total > 0) return precise;
      // 分词后为空（纯符号输入）：回退阶段无词可匹配，放行等于"不过滤"（2026-11-01 统一口径）。
      if (plan.fallback.length === 0) return precise;
    }
    return this.customerPage(base, query, plan.fallback);
  }

  /** 按匹配单元取一页客户：单元 = 精确阶段的一段或回退阶段的一个词（构造见 brand-keyword）。
   *  四字段（名称/联系人/电话/备注）任一命中即算该单元命中，跨单元 AND——字段口径 =
   *  身份线索：备注是用户免费别名区，进；bankName 公共值是噪音、email 填充率低，不进。 */
  private async customerPage(
    base: Prisma.CustomerWhereInput,
    query: CustomerListQuery,
    units: KeywordUnit[],
  ) {
    let where = base;
    if (units.length > 0) {
      where = {
        ...base,
        AND: units.map((unit) => ({
          OR: unitNeedles(unit).flatMap((n) => [
            { name: { contains: n, mode: 'insensitive' as const } },
            { contact: { contains: n, mode: 'insensitive' as const } },
            { phone: { contains: n, mode: 'insensitive' as const } },
            { remark: { contains: n, mode: 'insensitive' as const } },
          ]),
        })),
      };
    }
    const [rows, total, matchedIds] = await Promise.all([
      this.prisma.customer.findMany({
        where,
        orderBy: { id: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.customer.count({ where }),
      this.prisma.customer.findMany({ where, select: { id: true } }),
    ]);
    // 余额批量推导（四次分组查询无 N+1）：取当前筛选全量客户——页行余额与表尾欠款
    // 合计同源一张映射、一次聚合两处消费（合计=筛选全量非当前页，销售/资金列表同口径）
    const balances = await this.fundLedger.balancesOf(matchedIds.map((r) => r.id));
    let balanceSum = new Prisma.Decimal(0);
    for (const v of balances.values()) balanceSum = balanceSum.add(v);
    return {
      list: rows.map((r) => this.toCustomerDto(r, balances.get(Number(r.id)))),
      total,
      totals: [{ label: '欠款', value: moneyText(balanceSum) }],
    };
  }

  /**
   * 客户批量删除（客户列表多选 → 删除，与商品批量删除同口径）：
   * 被任何资金/单据引用的客户跳过并回报原因，其余在一个事务里删除；
   * 并发插入单据导致的外键冲突由 guardDb 整批兜底。
   *
   * **引用口径（2026-10-22 审计）**：sales_orders / sale_return_orders / payments /
   * opening_debts 四类全部算引用。旧实现只查 sales_orders，于是「只有退货单」「只有
   * 收款单/期初欠款」的客户会走到删除——而销售/退货的外键是 ON DELETE SET NULL，
   * 删除后赊账应收/退货冲减从所有客户余额里静默消失（钱直接不见）。
   */
  async customerBatchDelete(
    dto: CustomerBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<CustomerBatchDeleteResult> {
    const ids = dto.ids;
    const customers = await this.prisma.customer.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    const referenced = await this.referenceReasons(ids);
    const found = new Set(customers.map((c) => c.id.toString()));

    const deletable: bigint[] = [];
    const skipped: CustomerBatchDeleteResult['skipped'] = [];
    for (const id of ids) {
      const key = id.toString();
      const row = customers.find((c) => c.id.toString() === key);
      if (!found.has(key)) {
        skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
      } else if (referenced.has(key)) {
        skipped.push({ id, name: row!.name, reason: referenced.get(key)! });
      } else {
        deletable.push(BigInt(id));
      }
    }
    let deleted = 0;
    if (deletable.length) {
      deleted = await guardDb(
        () =>
          this.prisma.$transaction(async (tx) => {
            const r = await tx.customer.deleteMany({ where: { id: { in: deletable } } });
            return r.count;
          }),
        {
          fk: {
            code: ERR.CUSTOMER.IN_USE,
            message: '部分客户已被单据引用，本次未删除任何客户',
          },
        },
      );
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_BATCH_DELETE,
      targetDesc: `客户批量删除（${deleted} 个，跳过 ${skipped.length} 个）`,
      detail: { deleted, deletedIds: deletable.map((id) => Number(id)), skipped },
      ip,
    });
    return { deleted, skipped };
  }

  /**
   * 引用原因映射（批量：四次分组查询，无 N+1）。
   * 返回 customerId → 人类可读原因；未命中的客户可删。
   * 顺序 = 展示优先级：销售单 > 退货单 > 收款单 > 期初欠款。
   */
  private async referenceReasons(ids: number[]): Promise<Map<string, string>> {
    const bigIds = ids.map((v) => BigInt(v));
    const [sales, returns, payments, openings] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where: { customerId: { in: bigIds } },
        distinct: ['customerId'],
        select: { customerId: true },
      }),
      this.prisma.saleReturnOrder.findMany({
        where: { customerId: { in: bigIds } },
        distinct: ['customerId'],
        select: { customerId: true },
      }),
      this.prisma.payment.findMany({
        where: { customerId: { in: bigIds } },
        distinct: ['customerId'],
        select: { customerId: true },
      }),
      this.prisma.openingDebt.findMany({
        where: { customerId: { in: bigIds } },
        distinct: ['customerId'],
        select: { customerId: true },
      }),
    ]);
    const out = new Map<string, string>();
    const mark = (
      rows: Array<{ customerId: bigint | null }>,
      reason: string,
    ) => {
      for (const r of rows) {
        if (r.customerId == null) continue;
        const key = r.customerId.toString();
        if (!out.has(key)) out.set(key, reason);
      }
    };
    mark(sales as Array<{ customerId: bigint | null }>, '已有销售单');
    mark(returns as Array<{ customerId: bigint | null }>, '已有退货单');
    mark(payments as Array<{ customerId: bigint | null }>, '已有收款单');
    mark(openings as Array<{ customerId: bigint | null }>, '已有期初欠款');
    return out;
  }

  /**
   * 客户批量启停（列表多选 → 启用/停用，商品批量启停同口径）：
   * status 为枚举（契约 zod 锁定），updateMany 无唯一/FK 约束路径（guardDb 豁免同商品），
   * 重复置位幂等无害；停用只影响开单候选，历史单据不受影响。每次写一条 operation_logs。
   */
  async customerBatchStatus(
    dto: CustomerBatchStatusDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<{ updated: number }> {
    const ids = dto.ids.map((n) => BigInt(n));
    const result = await this.prisma.customer.updateMany({
      where: { id: { in: ids } },
      data: { status: dto.status },
    });
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_BATCH_STATUS,
      targetDesc: `客户批量${CUSTOMER_STATUS_NAMES[dto.status]}（${result.count} 个）`,
      detail: { count: result.count, status: dto.status, ids: dto.ids },
      ip,
    });
    return { updated: result.count };
  }

  async customerDetail(id: number): Promise<CustomerDto> {
    const row = await this.prisma.customer.findUnique({ where: { id: BigInt(id) } });
    if (!row) {
      throw new BizException(ERR.CUSTOMER.NOT_FOUND, '客户不存在或已被删除');
    }
    return this.toCustomerDto(row);
  }

  /**
   * 客户 360 视图（2026-09-24，客户域增强②）：累计成交（completed 聚合，lastSaleDate
   * 为流失判断锚点）+ 近期单据（8 张，id 供跳转销售详情——发现入口在画像、操作终点在列表）。
   * 纯销售侧推导；余额/账龄归资金域。
   */
  async customerStats(id: number) {
    const exists = await this.prisma.customer.findUnique({
      where: { id: BigInt(id) },
      select: { id: true },
    });
    if (!exists) {
      throw new BizException(ERR.CUSTOMER.NOT_FOUND, '客户不存在或已被删除');
    }
    const [totals, recent] = await Promise.all([
      this.prisma.salesOrder.aggregate({
        where: { customerId: BigInt(id), status: 'completed' },
        _count: { _all: true },
        _sum: { totalAmount: true },
        _max: { saleDate: true },
      }),
      this.prisma.salesOrder.findMany({
        where: { customerId: BigInt(id), status: 'completed' },
        select: { id: true, orderNo: true, saleDate: true, totalAmount: true, status: true },
        orderBy: { id: 'desc' },
        take: 8,
      }),
    ]);
    return {
      orderCount: totals._count._all,
      totalAmount: moneyText(totals._sum.totalAmount ?? '0'),
      lastSaleDate: totals._max.saleDate != null ? formatDate(totals._max.saleDate) : null,
      recentOrders: recent.map((o) => ({
        id: Number(o.id),
        orderNo: o.orderNo,
        saleDate: formatDate(o.saleDate),
        totalAmount: moneyText(o.totalAmount),
        status: o.status as 'pending' | 'completed',
      })),
    };
  }

  async customerCreate(dto: CustomerSaveDto, operator: JwtUserPayload, ip: string): Promise<CustomerDto> {
    const row = await guardDb(
      () => this.prisma.customer.create({ data: this.toCustomerData(dto) }),
      // 名称不区分大小写（2026-11-01 customers_name_lower_key）：单列 @unique 之外还有
      // lower(name) 表达式唯一索引，`ABC公司` 存在时建 `abc公司` 也撞这里 → 文案点明不区分大小写，
      // 否则用户看着列表里是 `ABC公司`、自己填的是 `abc公司`，会以为报错错了
      { unique: { code: ERR.CUSTOMER.IN_USE, message: '客户名称已存在（不区分大小写）' } },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_CREATE,
      targetId: row.id,
      targetDesc: `客户 ${row.name}`,
      ip,
    });
    return this.toCustomerDto(row);
  }

  // 只收 dto（2026-10-29）：id 在 `CustomerUpdateSchema` 里，签名再单列一个 id 就是同一个值
  // 两个来源；此前契约没有 Update 变体，控制器内联 extend、前端手拼 body（坑 94/102 形态）。
  async customerUpdate(dto: CustomerUpdateDto, operator: JwtUserPayload, ip: string): Promise<CustomerDto> {
    const before = await this.prisma.customer.findUnique({ where: { id: BigInt(dto.id) } });
    const row = await guardDb(
      () =>
        this.prisma.customer.update({
          where: { id: BigInt(dto.id) },
          data: {
            ...this.toCustomerData(dto),
            // status 缺省 = 不改动（启停走列表行内开关，与品牌/单位同款）
            ...(dto.status ? { status: dto.status } : {}),
          },
        }),
      {
        unique: { code: ERR.CUSTOMER.IN_USE, message: '客户名称已存在（不区分大小写）' },
        notFound: { code: ERR.CUSTOMER.NOT_FOUND, message: '客户不存在或已被删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_UPDATE,
      targetId: row.id,
      targetDesc: `客户 ${row.name}`,
      detail: {
        before: { name: before?.name, contact: before?.contact, phone: before?.phone },
        after: { name: row.name, contact: row.contact, phone: row.phone },
      },
      ip,
    });
    return this.toCustomerDto(row);
  }

  /**
   * 客户随手建（2026-09-24，开单发现客户未建档时顺手建，与品牌 ensure 同构）：
   * 名称忽略大小写防变体重档；撞到停用客户拦截（提示先启用）；并发撞名 P2002 回读。
   */
  async customerEnsure(dto: CustomerEnsureDto, operator: JwtUserPayload, ip: string): Promise<CustomerEnsureResult> {
    const existing = await this.prisma.customer.findFirst({
      where: { name: { equals: dto.name, mode: 'insensitive' } },
    });
    if (existing) {
      if (existing.status === CUSTOMER_STATUS.DISABLED) {
        throw new BizException(
          ERR.CUSTOMER.DISABLED,
          `客户「${existing.name}」已停用，请先在客户管理中启用后再使用`,
        );
      }
      return { id: Number(existing.id), name: existing.name, created: false };
    }
    try {
      const row = await this.prisma.customer.create({
        data: { name: dto.name },
        select: { id: true, name: true },
      });
      await this.opLog.log({
        userId: BigInt(operator.sub),
        username: operator.username,
        module: LOG_MODULES.CUSTOMER,
        action: LOG_ACTIONS.CUSTOMER_CREATE,
        targetId: row.id,
        targetDesc: `客户 ${row.name}（随手建）`,
        ip,
      });
      return { id: Number(row.id), name: row.name, created: true };
    } catch (e) {
      if (isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) {
        const row = await this.prisma.customer.findFirstOrThrow({
          where: { name: { equals: dto.name, mode: 'insensitive' } },
          select: { id: true, name: true, status: true },
        });
        if (row.status === CUSTOMER_STATUS.DISABLED) {
          throw new BizException(
            ERR.CUSTOMER.DISABLED,
            `客户「${row.name}」已停用，请先在客户管理中启用后再使用`,
          );
        }
        return { id: Number(row.id), name: row.name, created: false };
      }
      throw e;
    }
  }

  async customerDelete(id: number, operator: JwtUserPayload, ip: string) {
    // 先做应用层引用预检（与批量删除同口径，四类引用全覆盖）。
    // 关键：销售/退货单的外键历史上是 ON DELETE SET NULL——单删没有预检时，删除客户
    // 会把赊账销售变成「散客+赊账」，应收从所有客户余额里静默消失（2026-10-22 审计实测）。
    const reasons = await this.referenceReasons([id]);
    const reason = reasons.get(String(id));
    if (reason != null) {
      throw new BizException(
        ERR.CUSTOMER.IN_USE,
        `该客户${reason}，无法删除；可改为停用（历史单据与往来余额会保留）`,
      );
    }
    const row = await guardDb(
      () => this.prisma.customer.delete({ where: { id: BigInt(id) } }),
      {
        notFound: { code: ERR.CUSTOMER.NOT_FOUND, message: '客户不存在或已被删除' },
        // 预检与删除之间的并发新增引用：FK RESTRICT（2026-10-22 迁移）在此兜成 409
        fk: { code: ERR.CUSTOMER.IN_USE, message: '该客户已被单据引用，无法删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_DELETE,
      targetId: row.id,
      targetDesc: `客户 ${row.name}`,
      ip,
    });
    return { success: true as const };
  }

  // ---------------- 私有 ----------------

  // create/update 共用同一份字段映射，防两处漏改不一致（status 不在此：仅 update 可改、缺省不动）
  private toCustomerData(dto: CustomerSaveDto) {
    return {
      name: dto.name,
      contact: dto.contact,
      phone: dto.phone,
      address: dto.address,
      email: dto.email,
      wechat: dto.wechat,
      taxNo: dto.taxNo,
      bankName: dto.bankName,
      bankAccount: dto.bankAccount,
      remark: dto.remark,
    };
  }

  private toCustomerDto(r: {
    id: bigint;
    name: string;
    status: string;
    contact: string | null;
    phone: string | null;
    address: string | null;
    email: string | null;
    wechat: string | null;
    taxNo: string | null;
    bankName: string | null;
    bankAccount: string | null;
    remark: string | null;
    createdAt: Date;
  }, balance?: string): CustomerDto {
    return {
      id: Number(r.id),
      name: r.name,
      status: r.status as CustomerDto['status'],
      contact: r.contact,
      phone: r.phone,
      address: r.address,
      email: r.email,
      wechat: r.wechat,
      taxNo: r.taxNo,
      bankName: r.bankName,
      bankAccount: r.bankAccount,
      remark: r.remark,
      createdAt: formatDateTime(r.createdAt),
      // 欠款余额（2026-10-13 资金往来回归）：仅列表返回（详情走 /fund/customer-ledger）
      balance,
    };
  }
}
