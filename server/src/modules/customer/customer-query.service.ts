import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma-client/client.js';
import { normalizeForDup } from '@butler/api-contracts';
import type { CustomerDto, CustomerListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../common/prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { pagedListSql } from '../../common/db/page-query.js';
import { toWireId } from '../../common/utils/wire-id.js';
import {
  buildProductSearchPlan,
  buildProductSearchWhere,
  relevanceOrderSql,
  type ProductSearchPhase,
  type ProductSearchPlan,
} from '../product/item/product-search.js';
import {
  CUSTOMER_NOT_FOUND,
  CUSTOMER_ROW_SELECT,
  customerListConditions,
  nextCustomerSearchPhase,
  toCustomerDto,
  type CustomerNameRow,
  type CustomerSearchPhaseOutcome,
} from './customer-plan.js';

const CUSTOMER_PAGE_SELECT = Prisma.sql`id, name, status::text AS status, contact, phone, address, email, wechat,
  tax_no AS "taxNo", bank_name AS "bankName", bank_account AS "bankAccount",
  remark, created_at AS "createdAt", version, name_norm, search_text`;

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
  total: bigint;
};

type CustomerListPage = { list: CustomerDto[]; total: number };

@Injectable()
export class CustomerQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: CustomerListQuery): Promise<CustomerListPage> {
    const base = customerListConditions(query);
    const keyword = query.keyword ?? '';
    if (!keyword.trim()) return this.fetchPage(base, null, query);

    const plan = buildProductSearchPlan(keyword);
    const executed: CustomerSearchPhaseOutcome[] = [];
    let page: CustomerListPage | null = null;
    for (;;) {
      const phase = nextCustomerSearchPhase(plan, executed);
      if (phase == null) return page!;
      const result = await this.fetchPage(base, { plan, phase }, query);
      executed.push({ phase, total: result.total });
      page = result;
    }
  }

  private async fetchPage(
    base: Prisma.Sql[],
    search: { plan: ProductSearchPlan; phase: ProductSearchPhase } | null,
    query: CustomerListQuery,
  ): Promise<CustomerListPage> {
    const kw = search
      ? await buildProductSearchWhere(this.prisma, search.plan, search.phase, base, 'customers', {
          brandSurface: false,
        })
      : null;
    const whereSql = kw ?? Prisma.join(base, ' AND ');
    const order = search
      ? relevanceOrderSql(
          search.plan.q,
          search.phase === 'fallback-split' ? (search.plan.looseWords ?? search.plan.words) : search.plan.words,
          undefined,
          { specSurface: false },
        )
      : Prisma.sql`id DESC`;

    const rows = await this.prisma.$queryRaw<CustomerPageRow[]>(
      pagedListSql({
        select: CUSTOMER_PAGE_SELECT,
        from: Prisma.sql`customers`,
        where: whereSql,
        orderBy: order,
        outerOrderBy: search ? order : Prisma.sql`p.id DESC`,
        pageSize: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      }),
    );
    const total = Number(rows[0]?.total ?? 0);
    return {
      list: rows
        .filter((r): r is CustomerPageRow & { id: bigint } => r.id != null)
        .map((r) => toCustomerDto(r)),
      total,
    };
  }

  async options() {
    const rows = await this.prisma.customer.findMany({
      orderBy: { id: 'desc' },
      select: { id: true, name: true, status: true, searchText: true },
    });
    return {
      list: rows.map((r) => ({
        id: toWireId(r.id),
        name: r.name,
        status: r.status as CustomerDto['status'],
        searchText: r.searchText,
      })),
    };
  }

  async detail(id: bigint): Promise<CustomerDto> {
    const row = await this.prisma.customer.findUnique({
      where: { id },
      select: CUSTOMER_ROW_SELECT,
    });
    if (!row) {
      throw new BizException(CUSTOMER_NOT_FOUND.code, CUSTOMER_NOT_FOUND.message);
    }
    return toCustomerDto(row);
  }

  async findInUseReasons(
    ids: bigint[],
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const idList = Prisma.join(ids.map((id) => Prisma.sql`${id}::bigint`));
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
    return new Map(rows.map((r) => [toWireId(r.customerId), r.reason]));
  }

  async findCustomerByName(name: string): Promise<CustomerNameRow | null> {
    const query = Prisma.sql`
      SELECT id, name, status::text AS status FROM customers
      WHERE name_norm = ${normalizeForDup(name)}
      LIMIT 1
    `;
    const rows = await this.prisma.$queryRaw<CustomerNameRow[]>(query);
    return rows[0] ?? null;
  }
}
