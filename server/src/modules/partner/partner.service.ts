import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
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
} from '@butler/api-contracts';
import { CUSTOMER_STATUS_NAMES } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { FundService } from '../fund/fund.service.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../common/prisma/prisma-codes.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { formatDateTime, formatDate } from '../../common/utils/date.js';
import { moneyText } from '../../common/utils/money.js';
import { splitKeywords } from '../../common/utils/search-text.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 客户 CRUD（REQUIREMENTS 5.7）。
 * 名称唯一由 DB unique + guardDb 兜底（规则 B7）；删除引用保护见各方法注释。
 * 2026-10-04 精简：供应商与余额/账龄/对账单随采购/资金域退役。
 */

@Injectable()
export class PartnerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly fund: FundService,
  ) {}

  // ---------------- 客户 ----------------

  /** 客户列表：关键词/状态走 SQL，标准分页；
   *  「有欠款」筛选（2026-10-13 资金往来回归）= 余额（赊账应收−退货−收款）> 0 的客户；
   *  行余额经 fund.balancesOf 批量推导（零存储，详见 fund-aggregates.ts） */
  async customerList(query: CustomerListQuery) {
    const hasDebt = query.hasDebt === true;
    const debtIds = hasDebt ? await this.fund.debtCustomerIds() : null;
    // 全文检索（2026-10-16 对齐销售列表定稿口径）：空格分词多词 AND，每词命中 =
    // 名称/联系人/电话/备注 任意字段（跨词可跨字段，"张三 138" 交叉成立）。字段口径 =
    // 身份线索：备注是用户免费别名区，进；bankName 公共值是噪音、email 填充率低，不进。
    // 词经 splitKeywords 已归一小写，档案字段存原大小写——contains 必须 insensitive
    // （坑 55 同族）；纯符号输入分词为空 = 不约束
    let where: Prisma.CustomerWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(debtIds ? { id: { in: debtIds.map((v) => BigInt(v)) } } : {}),
    };
    const words = query.keyword?.trim() ? splitKeywords(query.keyword) : [];
    if (words.length > 0) {
      where = {
        ...where,
        AND: words.map((w) => ({
          OR: [
            { name: { contains: w, mode: 'insensitive' } },
            { contact: { contains: w, mode: 'insensitive' } },
            { phone: { contains: w, mode: 'insensitive' } },
            { remark: { contains: w, mode: 'insensitive' } },
          ],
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
    const balances = await this.fund.balancesOf(matchedIds.map((r) => r.id));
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
   * 已有销售单/退货单的客户跳过并回报原因，其余在一个事务里删除；
   * 并发插入单据导致的外键冲突由 guardDb 整批兜底。
   */
  async customerBatchDelete(
    dto: CustomerBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<CustomerBatchDeleteResult> {
    const ids = dto.ids;
    const [customers, hasSales] = await Promise.all([
      this.prisma.customer.findMany({
        where: { id: { in: ids } },
        select: { id: true, name: true },
      }),
      this.prisma.salesOrder.findMany({
        where: { customerId: { in: ids } },
        distinct: ['customerId'],
        select: { customerId: true },
      }),
    ]);
    const referenced = new Set(
      [...hasSales.map((r) => r.customerId)]
        .filter((v): v is bigint => v !== null)
        .map((v) => v.toString()),
    );
    const found = new Set(customers.map((c) => c.id.toString()));

    const deletable: bigint[] = [];
    const skipped: CustomerBatchDeleteResult['skipped'] = [];
    for (const id of ids) {
      const key = id.toString();
      const row = customers.find((c) => c.id.toString() === key);
      if (!found.has(key)) {
        skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
      } else if (referenced.has(key)) {
        skipped.push({ id, name: row!.name, reason: '已有销售单或退货单' });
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
            code: ERR.PARTNER.CUSTOMER_IN_USE,
            message: '部分客户已被单据引用，本次未删除任何客户',
          },
        },
      );
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PARTNER,
      action: LOG_ACTIONS.CUSTOMER_BATCH_DELETE,
      targetDesc: `客户批量删除（${deleted} 个，跳过 ${skipped.length} 个）`,
      detail: { deleted, deletedIds: deletable.map((id) => Number(id)), skipped },
      ip,
    });
    return { deleted, skipped };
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
      module: LOG_MODULES.PARTNER,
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
      throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除');
    }
    return this.toCustomerDto(row);
  }

  /**
   * 客户 360 视图（2026-09-24，客户域增强②）：累计成交（completed 聚合，lastSaleDate
   * 为流失判断锚点）+ 近期单据（8 张，id 供跳转销售详情——发现入口在画像、操作终点在列表）。
   * 2026-10-04 精简：账龄随资金域退役。
   */
  async customerStats(id: number) {
    const exists = await this.prisma.customer.findUnique({
      where: { id: BigInt(id) },
      select: { id: true },
    });
    if (!exists) {
      throw new BizException(ERR.PARTNER.CUSTOMER_NOT_FOUND, '客户不存在或已被删除');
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
      { unique: { code: ERR.PARTNER.CUSTOMER_IN_USE, message: '客户名称已存在' } },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PARTNER,
      action: LOG_ACTIONS.CUSTOMER_CREATE,
      targetId: row.id,
      targetDesc: `客户 ${row.name}`,
      ip,
    });
    return this.toCustomerDto(row);
  }

  async customerUpdate(id: number, dto: CustomerSaveDto, operator: JwtUserPayload, ip: string): Promise<CustomerDto> {
    const before = await this.prisma.customer.findUnique({ where: { id: BigInt(id) } });
    const row = await guardDb(
      () =>
        this.prisma.customer.update({
          where: { id: BigInt(id) },
          data: {
            ...this.toCustomerData(dto),
            // status 缺省 = 不改动（启停走列表行内开关，与品牌/单位同款）
            ...(dto.status ? { status: dto.status } : {}),
          },
        }),
      {
        unique: { code: ERR.PARTNER.CUSTOMER_IN_USE, message: '客户名称已存在' },
        notFound: { code: ERR.PARTNER.CUSTOMER_NOT_FOUND, message: '客户不存在或已被删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PARTNER,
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
      if (existing.status === 'disabled') {
        throw new BizException(
          ERR.PARTNER.CUSTOMER_DISABLED,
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
        module: LOG_MODULES.PARTNER,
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
        if (row.status === 'disabled') {
          throw new BizException(
            ERR.PARTNER.CUSTOMER_DISABLED,
            `客户「${row.name}」已停用，请先在客户管理中启用后再使用`,
          );
        }
        return { id: Number(row.id), name: row.name, created: false };
      }
      throw e;
    }
  }

  async customerDelete(id: number, operator: JwtUserPayload, ip: string) {
    const row = await guardDb(
      () => this.prisma.customer.delete({ where: { id: BigInt(id) } }),
      {
        notFound: { code: ERR.PARTNER.CUSTOMER_NOT_FOUND, message: '客户不存在或已被删除' },
        // M4 起被销售单/退货单引用（FK Restrict）
        fk: { code: ERR.PARTNER.CUSTOMER_IN_USE, message: '该客户已被单据引用，无法删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PARTNER,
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
