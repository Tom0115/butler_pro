import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import {
  CUSTOMER_OPTIONS_LIMIT,
  CUSTOMER_STATUS,
  CUSTOMER_UPDATE_FIELDS,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import { normalizeForDup } from '../../common/utils/name-dup.js';
import { toWireId } from '../../common/utils/wire-id.js';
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
  CustomerOption,
  CustomerOptionsQuery,
  CustomerSaveDto,
  CustomerUpdateDto,
} from '@butler/api-contracts';
import { CUSTOMER_STATUS_NAMES } from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { formatDateTime } from '../../common/utils/date.js';
import { type KeywordPhrase, buildCustomerSearchText, parseKeywordQuery } from '../../common/utils/search-text.js';
import { containsPattern, prefixPattern } from '../../common/utils/like-escape.js';
import { withWriteTx } from '../../common/crud/write-tx.js';
import { type CasDomain, updateWithCas } from '../../common/crud/cas.js';
import { assertArchiveEnabled } from '../product/master-data/archive-name.js';
import { runArchiveDelete, runArchiveBatchStatus, runArchiveBatchDelete } from '../product/master-data/archive-write.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../common/prisma/prisma-codes.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

type CustomerNameRow = { id: bigint; name: string; status: string };

type CustomerOptionRow = { id: bigint; name: string; status: string };

type CustomerPageRow = {
  id: bigint | null;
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

const CUSTOMER_DUP_CREATE_MESSAGE =
  '客户名称已存在；若属已停用的客户，请在客户管理中取消「隐藏停用客户」后启用';
const CUSTOMER_DUP_UPDATE_MESSAGE =
  '客户名称已存在（停用档同样占用名称）；请换一个名称，或到客户管理核对同名档案';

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

type CustomerAuditRow = {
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
};

type CustomerDeleteBeforeRow = CustomerAuditRow & { version: number };

function customerAuditSnapshot(row: CustomerAuditRow): Record<string, unknown> {
  return {
    name: row.name,
    status: row.status,
    contact: row.contact,
    phone: row.phone,
    address: row.address,
    email: row.email,
    wechat: row.wechat,
    taxNo: row.taxNo,
    bankName: row.bankName,
    bankAccount: row.bankAccount,
    remark: row.remark,
  };
}

@Injectable()
export class CustomerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: CustomerListQuery) {
    const keyword = query.keyword ?? '';
    const conds: Prisma.Sql[] = [];
    if (query.status) {
      conds.push(Prisma.sql`status::text = ${query.status}`);
    }
    conds.push(...this.keywordTokenConds(parseKeywordQuery(keyword)));
    const whereSql =
      conds.length > 0 ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
    const rank = this.nameRankSql(keyword);
    const orderSql = rank
      ? Prisma.sql`ORDER BY ${rank}, id DESC`
      : Prisma.sql`ORDER BY id DESC`;

    const skip = (query.page - 1) * query.pageSize;
    const sql = Prisma.sql`
      SELECT p.id, p.name, p.status, p.contact, p.phone, p.address, p.email, p.wechat,
             p.tax_no AS "taxNo", p.bank_name AS "bankName", p.bank_account AS "bankAccount",
             p.remark, p.created_at AS "createdAt", p.version, c.total_count
      FROM (SELECT count(*) AS total_count FROM customers ${whereSql}) c
      LEFT JOIN (
        SELECT id, name, status::text AS status, contact, phone, address, email, wechat,
               tax_no, bank_name, bank_account, remark, created_at, version
        FROM customers
        ${whereSql}
        ${orderSql}
        LIMIT ${query.pageSize} OFFSET ${skip}
      ) p ON true
    `;
    const rows = await this.prisma.$queryRaw<CustomerPageRow[]>(sql);
    const total = Number(rows[0]?.total_count ?? 0);
    return {
      list: rows
        .filter((r): r is CustomerPageRow & { id: bigint } => r.id != null)
        .map((r) => this.toDto(r)),
      total,
    };
  }

  async options(query: CustomerOptionsQuery): Promise<{ list: CustomerOption[] }> {
    const selectedIds = (query.selectedIds ?? []).map((v) => BigInt(v));
    const browse: Prisma.Sql[] = [];
    if (!query.includeDisabled) {
      browse.push(Prisma.sql`status::text = ${CUSTOMER_STATUS.ENABLED}`);
    }
    browse.push(...this.keywordTokenConds(parseKeywordQuery(query.keyword ?? '')));
    const browseSql = browse.length > 0 ? Prisma.join(browse, ' AND ') : Prisma.sql`TRUE`;
    const whereSql =
      selectedIds.length > 0
        ? Prisma.sql`WHERE ((${browseSql}) OR id IN (${Prisma.join(selectedIds)}))`
        : Prisma.sql`WHERE ${browseSql}`;

    const orderParts: Prisma.Sql[] = [];
    if (selectedIds.length > 0) {
      orderParts.push(Prisma.sql`(id IN (${Prisma.join(selectedIds)})) DESC`);
    }
    const rank = this.nameRankSql(query.keyword ?? '');
    if (rank) orderParts.push(rank);
    orderParts.push(Prisma.sql`id DESC`);
    const orderSql = Prisma.sql`ORDER BY ${Prisma.join(orderParts, ', ')}`;

    const rows = await this.prisma.$queryRaw<CustomerOptionRow[]>(Prisma.sql`
      SELECT id, name, status::text AS status
      FROM customers
      ${whereSql}
      ${orderSql}
      LIMIT ${selectedIds.length + CUSTOMER_OPTIONS_LIMIT}
    `);
    return {
      list: rows.map((r) => ({
        id: toWireId(r.id),
        name: r.name,
        status: r.status as CustomerOption['status'],
      })),
    };
  }

  async detail(id: bigint): Promise<CustomerDto> {
    const row = await this.prisma.customer.findUnique({
      where: { id },
      select: CUSTOMER_SELECT,
    });
    if (!row) {
      throw new BizException(ERR.CUSTOMER.NOT_FOUND, '客户不存在或已被删除');
    }
    return this.toDto(row);
  }

  async create(dto: CustomerSaveDto, operator: JwtUserPayload): Promise<CustomerDto> {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.CUSTOMER.EXISTS, message: CUSTOMER_DUP_CREATE_MESSAGE }, context: 'customerCreate' },
      async (tx) => {
        const row = await tx.customer.create({
          data: {
            ...this.toData(dto),
            nameNorm: normalizeForDup(dto.name),
            searchToken: buildCustomerSearchText({
              name: dto.name,
              contact: dto.contact ?? null,
              phone: dto.phone ?? null,
            }),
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
            detail: { snapshot: customerAuditSnapshot(row) },
          },
          { tx },
        );
        return this.toDto(row);
      },
    );
  }

  async update(dto: CustomerUpdateDto, operator: JwtUserPayload): Promise<CustomerDto> {
    let changedFields: (typeof CUSTOMER_UPDATE_FIELDS)[number][] = [];
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.CUSTOMER.EXISTS, message: CUSTOMER_DUP_UPDATE_MESSAGE }, context: 'customerUpdate' },
      async (tx) => {
        const outcome = await updateWithCas({
          domain: CUSTOMER_CAS,
          id: BigInt(dto.id),
          expectedVersion: dto.version,
          loadBefore: () => tx.customer.findUnique({ where: { id: BigInt(dto.id) }, select: CUSTOMER_SELECT }),
          buildPatch: (b) => {
            changedFields = CUSTOMER_UPDATE_FIELDS.filter(
              (key) => dto[key] !== undefined && dto[key] !== b[key],
            );
            if (changedFields.length === 0) return {};
            const next: Record<string, unknown> = {};
            for (const key of changedFields) {
              Object.assign(next, { [key]: dto[key] });
            }
            if (changedFields.includes('name')) {
              next.nameNorm = normalizeForDup(dto.name ?? b.name);
            }
            if (changedFields.includes('name') || changedFields.includes('contact') || changedFields.includes('phone')) {
              next.searchToken = buildCustomerSearchText({
                name: dto.name ?? b.name,
                contact: dto.contact !== undefined ? dto.contact : b.contact,
                phone: dto.phone !== undefined ? dto.phone : b.phone,
              });
            }
            return next;
          },
          update: (where, data) =>
            tx.customer.updateManyAndReturn({
              where,
              data: data as Prisma.CustomerUpdateManyMutationInput,
              select: CUSTOMER_SELECT,
            }),
          reload: () => tx.customer.findUnique({ where: { id: BigInt(dto.id) }, select: { version: true } }),
        });
        if (!outcome.changed) return this.toDto(outcome.before);
        const { before, row } = outcome;

        const beforeSnap: Record<string, unknown> = {};
        const afterSnap: Record<string, unknown> = {};
        for (const key of changedFields) {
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
            detail: { changed: changedFields, before: beforeSnap, after: afterSnap },
          },
          { tx },
        );
        return this.toDto(row);
      },
    );
  }
  async delete(dto: CustomerDeleteDto, operator: JwtUserPayload) {
    return runArchiveDelete<CustomerDeleteBeforeRow>({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      cas: CUSTOMER_CAS,
      id: dto.id,
      version: dto.version,
      context: 'customerDelete',
      label: '客户',
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_DELETE,
      inUseCode: ERR.CUSTOMER.IN_USE,
      inUseRaceMessage: '删除瞬间有单据挂上了该客户，本次未删除，请刷新后重试',
      inUseMessage: (reason) => `该客户${reason}，无法删除；可改为停用（历史单据会保留）`,
      loadBefore: (tx): Promise<CustomerDeleteBeforeRow | null> =>
        tx.customer.findUnique({
          where: { id: BigInt(dto.id) },
          select: {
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
            version: true,
          },
        }),
      snapshot: customerAuditSnapshot,
      referenceReason: async (tx, id) =>
        (await this.referenceReasons([toWireId(id)], tx)).get(String(toWireId(id))) ?? null,
      deleteRow: async (tx, id, version) =>
        (await tx.customer.deleteMany({ where: { id, version } })).count,
      reloadVersion: () =>
        this.prisma.customer.findUnique({ where: { id: BigInt(dto.id) }, select: { version: true } }),
    });
  }
  async batchStatus(
    dto: CustomerBatchStatusDto,
    operator: JwtUserPayload,
  ): Promise<CustomerBatchStatusResult> {
    return runArchiveBatchStatus({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      status: dto.status,
      statusLabel: CUSTOMER_STATUS_NAMES[dto.status],
      context: 'customerBatchStatus',
      label: '客户',
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_BATCH_STATUS,
      markChanged: (tx, ids) =>
        tx.customer.updateManyAndReturn({
          where: { id: { in: ids }, status: { not: dto.status } },
          data: { status: dto.status, version: { increment: 1 } },
          select: { id: true },
        }),
      findExisting: (tx, rest) =>
        tx.customer.findMany({ where: { id: { in: rest } }, select: { id: true } }),
    });
  }
  async batchDelete(
    dto: CustomerBatchIdsDto,
    operator: JwtUserPayload,
  ): Promise<CustomerBatchDeleteResult> {
    return runArchiveBatchDelete({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      context: 'customerBatchDelete',
      label: '客户',
      module: LOG_MODULES.CUSTOMER,
      action: LOG_ACTIONS.CUSTOMER_BATCH_DELETE,
      table: 'customers',
      inUseCode: ERR.CUSTOMER.IN_USE,
      inUseRaceMessage: '删除瞬间有单据挂上了该客户，本次未删除任何客户，请刷新后重试',
      listNames: (ids) =>
        this.prisma.customer.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        }),
      referenceReasons: (ids) => this.referenceReasons(ids.map((id) => toWireId(id))),
      refCheck: async (tx, aliveIds) =>
        this.referenceReasons(
          aliveIds.map((id) => toWireId(id)),
          tx,
        ),
      deleteRows: async (tx, ids) =>
        (await tx.customer.deleteMany({ where: { id: { in: ids } } })).count,
    });
  }
  async ensure(
    dto: CustomerEnsureDto,
    operator: JwtUserPayload,
  ): Promise<CustomerEnsureResult> {
    const existing = await this.findCustomerByName(dto.name);
    if (existing) {
      this.assertEnabled(existing);
      return { id: toWireId(existing.id), name: existing.name, created: false };
    }
    try {
      const row = await withWriteTx(this.prisma, { context: 'customerEnsure' }, async (tx) => {
        const created = await tx.customer.create({
          data: {
            name: dto.name,
            nameNorm: normalizeForDup(dto.name),
            searchToken: buildCustomerSearchText({ name: dto.name, contact: null, phone: null }),
            creatorId: BigInt(operator.sub),
          },
          select: {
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
          },
        });
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.CUSTOMER,
            action: LOG_ACTIONS.CUSTOMER_ENSURE,
            targetId: created.id,
            targetDesc: `客户 ${created.name}（随手建）`,
            detail: { snapshot: customerAuditSnapshot(created) },
          },
          { tx },
        );
        return created;
      });
      return { id: toWireId(row.id), name: row.name, created: true };
    } catch (e) {
      if (isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) {
        const row = await this.findCustomerByName(dto.name);
        if (row) {
          this.assertEnabled(row);
          return { id: toWireId(row.id), name: row.name, created: false };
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
    if (bigIds.length === 0) return new Map();
    const idList = Prisma.join(bigIds.map((id) => Prisma.sql`${id}::bigint`));
    const rows = await db.$queryRaw<Array<{ customerId: bigint; reason: string }>>`
      SELECT customer_id AS "customerId",
             CASE WHEN bool_or(kind = 'sale') THEN '已有销售单' ELSE '已有退货单' END AS reason
      FROM (
        SELECT customer_id, 'sale' AS kind FROM sales_orders WHERE customer_id IN (${idList})
        UNION ALL
        SELECT customer_id, 'return' AS kind FROM sale_return_orders WHERE customer_id IN (${idList})
      ) ref
      WHERE customer_id IS NOT NULL
      GROUP BY customer_id
    `;
    return new Map(rows.map((r) => [r.customerId.toString(), r.reason]));
  }

  private keywordTokenConds(units: KeywordPhrase[]): Prisma.Sql[] {
    return units.map(
      (unit) => Prisma.sql`search_token LIKE ${containsPattern(unit.compact || unit.raw)}`,
    );
  }

  private nameRankSql(keyword: string): Prisma.Sql | null {
    if (!keyword) return null;
    const exact = normalizeForDup(keyword);
    return Prisma.sql`(CASE WHEN name_norm = ${exact} THEN 0 WHEN name_norm LIKE ${prefixPattern(exact)} THEN 1 ELSE 2 END)`;
  }

  private async findCustomerByName(
    name: string,
    excludeId?: bigint,
  ): Promise<CustomerNameRow | null> {
    const query = Prisma.sql`
      SELECT id, name, status::text AS status FROM customers
      WHERE name_norm = ${normalizeForDup(name)}
      ${excludeId != null ? Prisma.sql`AND id <> ${excludeId}` : Prisma.empty}
      LIMIT 1
    `;
    const rows = await this.prisma.$queryRaw<CustomerNameRow[]>(query);
    return rows[0] ?? null;
  }


  private assertEnabled(row: CustomerNameRow) {
    assertArchiveEnabled(row, {
      disabledStatus: CUSTOMER_STATUS.DISABLED,
      code: ERR.CUSTOMER.DISABLED,
      label: '客户',
    });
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
      id: toWireId(r.id),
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
