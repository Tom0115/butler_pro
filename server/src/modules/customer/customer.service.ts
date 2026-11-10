import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  CUSTOMER_STATUS,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  toCompareKey,
} from '@butler/api-contracts';
import type {
  CustomerBatchDeleteResult,
  CustomerBatchIdsDto,
  CustomerBatchStatusDto,
  CustomerBatchStatusResult,
  CustomerDeleteDto,
  CustomerDto,
  CustomerEnsureDto,
  CustomerEnsureResult,
  CustomerListQuery,
  CustomerSaveDto,
  CustomerUpdateDto,
} from '@butler/api-contracts';
import { CUSTOMER_STATUS_NAMES } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { formatDateTime, formatDate } from '../../common/utils/date.js';
import { moneyText } from '../../common/utils/money.js';
import { type KeywordUnit, unitNeedles } from '../../common/utils/brand-keyword.js';
import { buildCustomerSearchText, parseKeywordQuery } from '../../common/utils/search-text.js';
import { escapeLikePattern } from '../../common/utils/like-escape.js';
import { withWriteTx } from '../../common/crud/write-tx.js';
import { assertCasVersion, requireCasRow, type CasDomain } from '../../common/crud/cas.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../common/prisma/prisma-codes.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

type ArchiveNameConflictDetails = {
  reason: 'archive_disabled_conflict' | 'archive_name_taken';
  existing: { id: number; name: string; status: string } | null;
};

type CustomerNameRow = { id: bigint; name: string; status: string };

type CustomerPageRow = {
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
  version: number;
  total_count: bigint;
};

const CUSTOMER_CAS: CasDomain = {
  domain: 'customer',
  notFound: { code: ERR.CUSTOMER.NOT_FOUND, message: '客户不存在或已被删除' },
  conflict: { code: ERR.CUSTOMER.VERSION_CONFLICT, message: '该客户已被他人修改，请刷新后重试' },
};

const CUSTOMER_SELECT = {
  id: true,
  name: true,
  status: true,
  contact: true,
  phone: true,
  address: true,
  email: true,
  wechat: true,
  taxNo: true,
  bankName: true,
  bankAccount: true,
  remark: true,
  createdAt: true,
  version: true,
} satisfies Prisma.CustomerSelect;

@Injectable()
export class CustomerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: CustomerListQuery) {
    const keyword = query.keyword?.trim() ?? '';
    const units = keyword ? parseKeywordQuery(keyword) : [];
    return this.customerPage(query, units, keyword);
  }

  private async customerPage(query: CustomerListQuery, units: KeywordUnit[], keyword: string) {
    const includeRemark = query.searchScope !== 'picker';
    const conds: Prisma.Sql[] = [];
    if (query.status) conds.push(Prisma.sql`status::text = ${query.status}`);
    for (const unit of units) {
      const ors: Prisma.Sql[] = [];
      for (const n of unitNeedles(unit).map((v) => escapeLikePattern(v))) {
        const pattern = `%${n}%`;
        ors.push(Prisma.sql`search_token LIKE ${pattern}`);
        ors.push(Prisma.sql`name ILIKE ${pattern}`);
        ors.push(Prisma.sql`phone ILIKE ${pattern}`);
        if (includeRemark) ors.push(Prisma.sql`remark ILIKE ${pattern}`);
      }
      conds.push(Prisma.sql`(${Prisma.join(ors, ' OR ')})`);
    }
    const whereSql =
      conds.length > 0 ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;

    let orderSql = Prisma.sql`ORDER BY id ASC`;
    if (keyword) {
      const exact = keyword.toLowerCase();
      const prefix = `${escapeLikePattern(exact)}%`;
      orderSql = Prisma.sql`ORDER BY (CASE WHEN lower(name) = ${exact} THEN 0 WHEN name ILIKE ${prefix} THEN 1 ELSE 2 END), id ASC`;
    }

    const skip = (query.page - 1) * query.pageSize;
    const sql = Prisma.sql`
      SELECT id, name, status::text AS status, contact, phone, address, email, wechat,
             tax_no AS "taxNo", bank_name AS "bankName", bank_account AS "bankAccount",
             remark, created_at AS "createdAt", version,
             count(*) OVER() AS total_count
      FROM customers
      ${whereSql}
      ${orderSql}
      LIMIT ${query.pageSize} OFFSET ${skip}
    `;
    const rows = await this.prisma.$queryRaw<CustomerPageRow[]>(sql);

    if (rows.length > 0) {
      return { list: rows.map((r) => this.toDto(r)), total: Number(rows[0]!.total_count) };
    }

    const counted = await this.prisma.$queryRaw<Array<{ total: bigint | number }>>(
      Prisma.sql`SELECT count(*) AS total FROM customers ${whereSql}`,
    );
    return { list: [], total: Number(counted[0]?.total ?? 0) };
  }

  async detail(id: number): Promise<CustomerDto> {
    const row = await this.prisma.customer.findUnique({
      where: { id: BigInt(id) },
      select: CUSTOMER_SELECT,
    });
    if (!row) {
      throw new BizException(ERR.CUSTOMER.NOT_FOUND, '客户不存在或已被删除');
    }
    return this.toDto(row);
  }

  async stats(id: number) {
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

  async create(dto: CustomerSaveDto, operator: JwtUserPayload, ip: string): Promise<CustomerDto> {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.CUSTOMER.EXISTS, message: '客户名称已存在' }, context: 'customerCreate' },
      async (tx) => {
        const row = await tx.customer.create({
          data: {
            ...this.toData(dto),
            searchToken: buildCustomerSearchText({ name: dto.name, contact: dto.contact ?? null }),
            creatorId: BigInt(operator.sub),
          },
        });
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.CUSTOMER,
            action: LOG_ACTIONS.CUSTOMER_CREATE,
            targetId: row.id,
            targetDesc: `客户 ${row.name}`,
            ip,
          },
          { tx },
        );
        return this.toDto(row);
      },
    ).catch((e) => this.refineNameConflict('客户', dto.name, e));
  }

  async update(dto: CustomerUpdateDto, operator: JwtUserPayload, ip: string): Promise<CustomerDto> {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.CUSTOMER.EXISTS, message: '客户名称已存在' }, context: 'customerUpdate' },
      async (tx) => {
        const before = await tx.customer.findUnique({ where: { id: BigInt(dto.id) } });
        if (!before) {
          throw new BizException(ERR.CUSTOMER.NOT_FOUND, '客户不存在或已被删除');
        }

        const patch: Prisma.CustomerUpdateManyMutationInput = {};
        const changed: string[] = [];
        if (dto.name !== undefined && dto.name !== before.name) {
          patch.name = dto.name;
          changed.push('name');
        }
        if (dto.contact !== undefined && dto.contact !== before.contact) {
          patch.contact = dto.contact;
          changed.push('contact');
        }
        if (dto.phone !== undefined && dto.phone !== before.phone) {
          patch.phone = dto.phone;
          changed.push('phone');
        }
        if (dto.address !== undefined && dto.address !== before.address) {
          patch.address = dto.address;
          changed.push('address');
        }
        if (dto.email !== undefined && dto.email !== before.email) {
          patch.email = dto.email;
          changed.push('email');
        }
        if (dto.wechat !== undefined && dto.wechat !== before.wechat) {
          patch.wechat = dto.wechat;
          changed.push('wechat');
        }
        if (dto.taxNo !== undefined && dto.taxNo !== before.taxNo) {
          patch.taxNo = dto.taxNo;
          changed.push('taxNo');
        }
        if (dto.bankName !== undefined && dto.bankName !== before.bankName) {
          patch.bankName = dto.bankName;
          changed.push('bankName');
        }
        if (dto.bankAccount !== undefined && dto.bankAccount !== before.bankAccount) {
          patch.bankAccount = dto.bankAccount;
          changed.push('bankAccount');
        }
        if (dto.remark !== undefined && dto.remark !== before.remark) {
          patch.remark = dto.remark;
          changed.push('remark');
        }
        if (dto.status !== undefined && dto.status !== before.status) {
          patch.status = dto.status;
          changed.push('status');
        }
        const nameChanged = dto.name !== undefined && dto.name !== before.name;
        const contactChanged = dto.contact !== undefined && dto.contact !== before.contact;
        if (nameChanged || contactChanged) {
          patch.searchToken = buildCustomerSearchText({
            name: dto.name ?? before.name,
            contact: contactChanged ? (dto.contact ?? null) : before.contact,
          });
        }
        if (changed.length === 0) {
          return this.toDto(before);
        }

        const rows = await tx.customer.updateManyAndReturn({
          where: { id: BigInt(dto.id), version: dto.version },
          data: { ...patch, version: { increment: 1 } },
        });

        const row = await requireCasRow(
          rows[0] ?? null,
          () => tx.customer.findUnique({ where: { id: BigInt(dto.id) }, select: { version: true } }),
          CUSTOMER_CAS,
          dto.version,
        );

        const beforeSnap: Record<string, unknown> = {};
        const afterSnap: Record<string, unknown> = {};
        for (const key of changed) {
          beforeSnap[key] = (before as unknown as Record<string, unknown>)[key];
          afterSnap[key] = (row as unknown as Record<string, unknown>)[key];
        }

        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.CUSTOMER,
            action: LOG_ACTIONS.CUSTOMER_UPDATE,
            targetId: row.id,
            targetDesc: `客户 ${row.name}`,
            detail: { changed, before: beforeSnap, after: afterSnap },
            ip,
          },
          { tx },
        );
        return this.toDto(row);
      },
    ).catch((e) => {
      if (dto.name === undefined) throw e;
      return this.refineNameConflict('客户', dto.name, e, BigInt(dto.id));
    });
  }

  async delete(dto: CustomerDeleteDto, operator: JwtUserPayload, ip: string) {
    const result = await withWriteTx(
      this.prisma,
      {
        fk: {
          code: ERR.CUSTOMER.IN_USE,
          message: '删除瞬间有单据挂上了该客户，本次未删除，请刷新后重试',
        },
        context: 'customerDelete',
      },
      async (tx) => {
        const before = await tx.customer.findUnique({
          where: { id: BigInt(dto.id) },
          select: { name: true, status: true, version: true },
        });
        assertCasVersion(before, CUSTOMER_CAS, dto.version);

        const reasons = await this.referenceReasons([dto.id], tx);
        const reason = reasons.get(String(dto.id));
        if (reason != null) {
          throw new BizException(
            ERR.CUSTOMER.IN_USE,
            `该客户${reason}，无法删除；可改为停用（历史单据会保留）`,
          );
        }

        const deleted = await tx.customer.deleteMany({
          where: { id: BigInt(dto.id), version: dto.version },
        });
        if (deleted.count === 0) return { count: 0 };

        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.CUSTOMER,
            action: LOG_ACTIONS.CUSTOMER_DELETE,
            targetId: BigInt(dto.id),
            targetDesc: `客户 ${before.name}`,
            detail: { name: before.name, status: before.status },
            ip,
          },
          { tx },
        );
        return { count: deleted.count };
      },
    );

    if (result.count === 0) {
      const still = await this.prisma.customer.findUnique({
        where: { id: BigInt(dto.id) },
        select: { version: true },
      });
      assertCasVersion(still, CUSTOMER_CAS, dto.version);
    }
    return { success: true as const };
  }

  async batchStatus(
    dto: CustomerBatchStatusDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<CustomerBatchStatusResult> {
    const ids = dto.ids.map((n) => BigInt(n));

    return withWriteTx(this.prisma, { context: 'customerBatchStatus' }, async (tx) => {
      const rows = await tx.customer.updateManyAndReturn({
        where: { id: { in: ids }, status: { not: dto.status } },
        data: { status: dto.status, version: { increment: 1 } },
        select: { id: true },
      });
      const changedIds = rows.map((r) => Number(r.id));
      const changedSet = new Set(changedIds);

      const rest = dto.ids.filter((id) => !changedSet.has(id));
      const existing =
        rest.length > 0
          ? await tx.customer.findMany({
              where: { id: { in: rest.map((n) => BigInt(n)) } },
              select: { id: true },
            })
          : [];
      const existingSet = new Set(existing.map((r) => Number(r.id)));
      const skipped: CustomerBatchStatusResult['skipped'] = rest.map((id) => ({
        id,
        reason: existingSet.has(id) ? 'already' : 'missing',
      }));

      await this.opLog.log(
        {
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.CUSTOMER,
          action: LOG_ACTIONS.CUSTOMER_BATCH_STATUS,
          targetDesc: `客户批量${CUSTOMER_STATUS_NAMES[dto.status]}（${changedIds.length} 个）`,
          detail: {
            count: changedIds.length,
            status: dto.status,
            ids: changedIds,
            skipped: skipped.length,
          },
          ip,
        },
        { tx },
      );
      const result: CustomerBatchStatusResult = { updated: changedIds.length, skipped };
      return result;
    });
  }

  async batchDelete(
    dto: CustomerBatchIdsDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<CustomerBatchDeleteResult> {
    const ids = dto.ids;
    const customers = await this.prisma.customer.findMany({
      where: { id: { in: ids.map((id) => BigInt(id)) } },
      select: { id: true, name: true },
    });
    const nameOf = new Map(customers.map((c) => [String(c.id), c.name]));
    const referenced = await this.referenceReasons(ids);

    const skipped: CustomerBatchDeleteResult['skipped'] = [];
    const deletable: bigint[] = [];
    for (const id of ids) {
      const name = nameOf.get(String(id));
      if (!name) {
        skipped.push({ id, name: `#${id}`, reason: '不存在或已被删除' });
        continue;
      }
      const reason = referenced.get(String(id));
      if (reason != null) {
        skipped.push({ id, name, reason });
        continue;
      }
      deletable.push(BigInt(id));
    }

    const attempted = ids.length;
    let deleted = 0;
    let finalSkipped = skipped;

    if (deletable.length > 0) {
      const outcome = await withWriteTx(
        this.prisma,
        {
          fk: {
            code: ERR.CUSTOMER.IN_USE,
            message: '删除瞬间有单据挂上了该客户，本次未删除任何客户，请刷新后重试',
          },
          context: 'customerBatchDelete',
        },
        async (tx) => {
          const idList = Prisma.join(deletable.map((id) => Prisma.sql`${id}::bigint`));
          const locked = await tx.$queryRaw<Array<{ id: bigint; name: string }>>`
            SELECT id, name FROM customers WHERE id IN (${idList}) ORDER BY id FOR NO KEY UPDATE
          `;
          const alive = new Set(locked.map((r) => String(r.id)));
          const vanished = deletable.filter((id) => !alive.has(String(id)));
          const allSkipped = [
            ...skipped,
            ...vanished.map((id) => ({ id: Number(id), name: `#${id}`, reason: '不存在或已被删除' })),
          ];
          let count = 0;
          if (locked.length > 0) {
            const result = await tx.customer.deleteMany({
              where: { id: { in: locked.map((r) => r.id) } },
            });
            count = result.count;
          }

          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
              username: operator.username,
              module: LOG_MODULES.CUSTOMER,
              action: LOG_ACTIONS.CUSTOMER_BATCH_DELETE,
              targetDesc: `客户批量删除（${count} 个，跳过 ${allSkipped.length} 个）`,
              detail: {
                attempted,
                deleted: count,
                candidates: locked.map((r) => ({ id: Number(r.id), name: r.name })),
                skipped: allSkipped,
              },
              ip,
            },
            { tx },
          );

          return { count, skipped: allSkipped };
        },
      );
      deleted = outcome.count;
      finalSkipped = outcome.skipped;
    } else {
      await withWriteTx(this.prisma, { context: 'customerBatchDeleteEmpty' }, async (tx) => {
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.CUSTOMER,
            action: LOG_ACTIONS.CUSTOMER_BATCH_DELETE,
            targetDesc: `客户批量删除（0 个，跳过 ${skipped.length} 个）`,
            detail: { attempted, deleted: 0, candidates: [], skipped },
            ip,
          },
          { tx },
        );
      });
    }

    return { deleted, skipped: finalSkipped };
  }

  async ensure(
    dto: CustomerEnsureDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<CustomerEnsureResult> {
    const existing = await this.findCustomerByName(dto.name);
    if (existing) {
      this.assertEnabled(existing);
      return { id: Number(existing.id), name: existing.name, created: false };
    }
    try {
      const row = await withWriteTx(this.prisma, { context: 'customerEnsure' }, async (tx) => {
        const created = await tx.customer.create({
          data: {
            name: dto.name,
            searchToken: buildCustomerSearchText({ name: dto.name, contact: null }),
            creatorId: BigInt(operator.sub),
          },
          select: { id: true, name: true },
        });
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.CUSTOMER,
            action: LOG_ACTIONS.CUSTOMER_ENSURE,
            targetId: created.id,
            targetDesc: `客户 ${created.name}（随手建）`,
            ip,
          },
          { tx },
        );
        return created;
      });
      return { id: Number(row.id), name: row.name, created: true };
    } catch (e) {
      if (isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) {
        const row = await this.findCustomerByName(dto.name);
        if (row) {
          this.assertEnabled(row);
          return { id: Number(row.id), name: row.name, created: false };
        }
      }
      throw e;
    }
  }

  private async referenceReasons(
    ids: number[],
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<Map<string, string>> {
    const bigIds = ids.map((v) => BigInt(v));
    const [sales, returns] = await Promise.all([
      db.salesOrder.findMany({
        where: { customerId: { in: bigIds } },
        distinct: ['customerId'],
        select: { customerId: true },
      }),
      db.saleReturnOrder.findMany({
        where: { customerId: { in: bigIds } },
        distinct: ['customerId'],
        select: { customerId: true },
      }),
    ]);
    const out = new Map<string, string>();
    const mark = (rows: Array<{ customerId: bigint | null }>, reason: string) => {
      for (const r of rows) {
        if (r.customerId == null) continue;
        const key = r.customerId.toString();
        if (!out.has(key)) out.set(key, reason);
      }
    };
    mark(sales as Array<{ customerId: bigint | null }>, '已有销售单');
    mark(returns as Array<{ customerId: bigint | null }>, '已有退货单');
    return out;
  }

  private async findCustomerByName(
    name: string,
    excludeId?: bigint,
  ): Promise<CustomerNameRow | null> {
    const query = Prisma.sql`
      SELECT id, name, status::text AS status FROM customers
      WHERE lower(name) = lower(${name})
      ${excludeId != null ? Prisma.sql`AND id <> ${excludeId}` : Prisma.empty}
      LIMIT 1
    `;
    const rows = await this.prisma.$queryRaw<CustomerNameRow[]>(query);
    const fast = rows[0];
    if (fast) return fast;

    const notSelf = excludeId != null ? { id: { not: excludeId } } : {};
    const all = await this.prisma.customer.findMany({
      where: notSelf,
      select: { id: true, name: true, status: true },
    });
    const key = toCompareKey(name);
    return all.find((r) => toCompareKey(r.name) === key) ?? null;
  }

  private async refineNameConflict(
    label: string,
    name: string,
    err: unknown,
    excludeId?: bigint,
  ): Promise<never> {
    if (err instanceof BizException && err.bizCode === ERR.CUSTOMER.EXISTS) {
      const dup = await this.findCustomerByName(name, excludeId);
      const disabledDup = dup?.status === CUSTOMER_STATUS.DISABLED ? dup : null;
      const details: ArchiveNameConflictDetails = {
        reason: disabledDup ? 'archive_disabled_conflict' : 'archive_name_taken',
        existing: dup ? { id: Number(dup.id), name: dup.name, status: dup.status } : null,
      };
      throw new BizException(
        ERR.CUSTOMER.EXISTS,
        disabledDup
          ? `${label}「${disabledDup.name}」已存在但处于停用状态：在${label}管理中取消勾选「隐藏停用${label}」即可看到并启用它（启用后就是这条档案），或换一个名称`
          : `${label}名称已存在`,
        details,
      );
    }
    throw err;
  }

  private assertEnabled(row: CustomerNameRow) {
    if (row.status === CUSTOMER_STATUS.DISABLED) {
      const details: ArchiveNameConflictDetails = {
        reason: 'archive_disabled_conflict',
        existing: { id: Number(row.id), name: row.name, status: row.status },
      };
      throw new BizException(
        ERR.CUSTOMER.DISABLED,
        `客户「${row.name}」已停用，请先在客户管理中启用后再使用`,
        details,
      );
    }
  }

  private toData(dto: CustomerSaveDto) {
    return {
      name: dto.name,
      contact: dto.contact ?? null,
      phone: dto.phone ?? null,
      address: dto.address ?? null,
      email: dto.email ?? null,
      wechat: dto.wechat ?? null,
      taxNo: dto.taxNo ?? null,
      bankName: dto.bankName ?? null,
      bankAccount: dto.bankAccount ?? null,
      remark: dto.remark ?? null,
    };
  }

  private toDto(r: {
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
    version: number;
  }): CustomerDto {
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
      version: r.version,
    };
  }
}
