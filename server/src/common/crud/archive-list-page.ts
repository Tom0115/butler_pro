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

export async function listArchivePage<T extends { id: bigint | null; total_count: bigint | number }>(
  input: ArchiveListPageInput,
): Promise<{ rows: T[]; total: number }> {
  const skip = (input.page - 1) * input.pageSize;
  const rows = await input.db.$queryRaw<T[]>(
    Prisma.sql`
      SELECT p.*, c.total_count
      FROM (SELECT count(*) AS total_count FROM ${Prisma.raw(input.table)} ${input.whereSql}) c
      LEFT JOIN (
        SELECT ${input.selectSql}
        FROM ${Prisma.raw(input.table)}
        ${input.whereSql}
        ORDER BY id DESC
        LIMIT ${input.pageSize} OFFSET ${skip}
      ) p ON true
    `,
  );
  const total = Number(rows[0]?.total_count ?? 0);
  return { rows: rows.filter((r) => r.id != null), total };
}
