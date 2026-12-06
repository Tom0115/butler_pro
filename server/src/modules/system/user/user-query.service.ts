import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import type { UserDto, UserListQuery } from '@butler/api-contracts';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { pagedListSql } from '../../../common/db/page-query.js';
import { toUserDto, userListConditions, type UserListRow } from './user-plan.js';

const USER_LIST_SELECT = Prisma.sql`u.id, u.username, u.name, u.status::text AS status,
  u.last_login_at AS "lastLoginAt", u.remark, u.created_at AS "createdAt"`;

@Injectable()
export class UserQueryService {
  constructor(private readonly prisma: PrismaService) {}

  async list(query: UserListQuery): Promise<{ list: UserDto[]; total: number }> {
    const whereSql = Prisma.join(userListConditions(query), ' AND ');
    const rows = await this.prisma.$queryRaw<UserListRow[]>(
      pagedListSql({
        select: USER_LIST_SELECT,
        from: Prisma.sql`users u`,
        where: whereSql,
        orderBy: Prisma.sql`id ASC`,
        outerOrderBy: Prisma.sql`p.id ASC`,
        pageSize: query.pageSize,
        offset: (query.page - 1) * query.pageSize,
      }),
    );
    const total = Number(rows[0]?.total ?? 0);
    const list = rows
      .filter((r): r is UserListRow & { id: bigint } => r.id != null)
      .map((r) => toUserDto(r));
    return { list, total };
  }
}
