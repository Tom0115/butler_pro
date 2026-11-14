import { Prisma } from '../../generated/prisma-client/client.js';
import type { PrismaService } from '../../modules/prisma/prisma.service.js';

export type ArchiveListTable = 'brands' | 'units';

export interface ArchiveListPageInput {
  db: Pick<PrismaService, '$queryRaw'>;
  table: ArchiveListTable;
  selectSql: Prisma.Sql;
  whereSql: Prisma.Sql;
  page: number;
  pageSize: number;
}

export async function listArchivePage<T extends { total_count: bigint | number }>(
  input: ArchiveListPageInput,
): Promise<{ rows: T[]; total: number }> {
  const skip = (input.page - 1) * input.pageSize;
  const rows = await input.db.$queryRaw<T[]>(
    Prisma.sql`
      SELECT ${input.selectSql}, count(*) OVER() AS total_count
      FROM ${Prisma.raw(input.table)}
      ${input.whereSql}
      ORDER BY id DESC
      LIMIT ${input.pageSize} OFFSET ${skip}
    `,
  );
  if (rows.length > 0) {
    return { rows, total: Number(rows[0]!.total_count) };
  }
  const counted = await input.db.$queryRaw<Array<{ total: bigint | number }>>(
    Prisma.sql`SELECT count(*) AS total FROM ${Prisma.raw(input.table)} ${input.whereSql}`,
  );
  return { rows: [], total: Number(counted[0]?.total ?? 0) };
}
