import { Prisma } from '../../generated/prisma-client/client.js';

export interface PagedListSpec {
  select: Prisma.Sql;
  from: Prisma.Sql;
  where: Prisma.Sql;
  orderBy: Prisma.Sql;
  outerOrderBy: Prisma.Sql;
  pageSize: number;
  offset: number;
}

export function pagedListSql(spec: PagedListSpec): Prisma.Sql {
  return Prisma.sql`
    WITH filtered AS (
      SELECT ${spec.select}
      FROM ${spec.from}
      WHERE ${spec.where}
    ),
    page AS (
      SELECT * FROM filtered
      ORDER BY ${spec.orderBy}
      LIMIT ${spec.pageSize} OFFSET ${spec.offset}
    ),
    total AS (SELECT count(*)::bigint AS total FROM filtered)
    SELECT t.total, p.* FROM total t LEFT JOIN page p ON TRUE
    ORDER BY ${spec.outerOrderBy}
  `;
}
