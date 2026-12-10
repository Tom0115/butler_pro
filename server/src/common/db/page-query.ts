import { Prisma } from '../../generated/prisma-client/client.js';

export interface PagedListSpec {
  select: Prisma.Sql;
  from: Prisma.Sql;
  where: Prisma.Sql;
  orderBy: Prisma.Sql;
  outerOrderBy: Prisma.Sql;
  page: number;
  pageSize: number;
}

export function pagedOffset(page: number, pageSize: number): number {
  return (page - 1) * pageSize;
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
      LIMIT ${spec.pageSize} OFFSET ${pagedOffset(spec.page, spec.pageSize)}
    ),
    total AS (SELECT count(*)::bigint AS total FROM filtered)
    SELECT t.total, p.* FROM total t LEFT JOIN page p ON TRUE
    ORDER BY ${spec.outerOrderBy}
  `;
}

export function shapePagedList<TRaw extends { id: bigint | null; total: bigint | number }, TDto>(
  rows: TRaw[],
  map: (row: TRaw & { id: bigint }) => TDto,
): { list: TDto[]; total: number } {
  return {
    list: rows.filter((r): r is TRaw & { id: bigint } => r.id != null).map((r) => map(r)),
    total: Number(rows[0]?.total ?? 0),
  };
}
