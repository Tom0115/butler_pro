import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type {
  CategoryNode,
  CategorySaveDto,
  CategoryTreeQuery,
} from '@butler/api-contracts';
import { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { OperationLogService } from '../system/operation-log.service.js';
import type { JwtUserPayload } from '../auth/auth.decorators.js';

/**
 * 商品分类：两级封顶（REQUIREMENTS 5.6）。
 * 唯一性由 DB 部分唯一索引兜底（大类名全局唯一 / 小类名同父唯一）；
 * 两级封顶与"有子分类不可删"由自引用外键 RESTRICT + 应用层校验双层保证。
 */
@Injectable()
export class CategoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async tree(query: CategoryTreeQuery) {
    const all = await this.prisma.category.findMany({
      where: query.keyword ? { name: { contains: query.keyword } } : undefined,
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    // 两级树由平铺数据组装（数据量 < 100，内存组装）
    const byParent = new Map<bigint | null, typeof all>();
    for (const row of all) {
      const key = row.parentId ?? null;
      const bucket = byParent.get(key);
      if (bucket) bucket.push(row);
      else byParent.set(key, [row]);
    }
    const list: CategoryNode[] = (byParent.get(null) ?? []).map((parent) => ({
      id: Number(parent.id),
      name: parent.name,
      sortOrder: parent.sortOrder,
      children: (byParent.get(parent.id) ?? []).map((child) => ({
        id: Number(child.id),
        name: child.name,
        sortOrder: child.sortOrder,
      })),
    }));
    return { list };
  }

  async create(dto: CategorySaveDto, operator: JwtUserPayload, ip: string) {
    // 两级封顶：parentId 指向的分类必须是一级大类
    if (dto.parentId != null) {
      const parent = await this.prisma.category.findUnique({
        where: { id: BigInt(dto.parentId) },
      });
      if (!parent) {
        throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '上级分类不存在');
      }
      if (parent.parentId !== null) {
        throw new BizException(
          ERR.PRODUCT.CATEGORY_LEVEL_EXCEEDED,
          '分类最多两级，不能在子分类下再建分类',
        );
      }
    }
    const row = await guardDb(
      () =>
        this.prisma.category.create({
          data: {
            name: dto.name,
            parentId: dto.parentId != null ? BigInt(dto.parentId) : null,
            sortOrder: dto.sortOrder ?? 0,
          },
        }),
      { unique: { code: ERR.PRODUCT.NAME_DUPLICATED, message: '同级下已存在同名分类' } },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.CATEGORY_CREATE,
      targetId: row.id,
      targetDesc: `分类 ${row.name}${dto.parentId != null ? '（子分类）' : '（大类）'}`,
      ip,
    });
    return this.toNode(row);
  }

  async update(id: number, dto: CategorySaveDto, operator: JwtUserPayload, ip: string) {
    const before = await this.prisma.category.findUnique({ where: { id: BigInt(id) } });
    const row = await guardDb(
      () =>
        this.prisma.category.update({
          where: { id: BigInt(id) },
          data: { name: dto.name, sortOrder: dto.sortOrder },
        }),
      {
        unique: { code: ERR.PRODUCT.NAME_DUPLICATED, message: '同级下已存在同名分类' },
        notFound: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '分类不存在或已被删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.CATEGORY_UPDATE,
      targetId: row.id,
      targetDesc: `分类 ${row.name}`,
      detail: { before: before?.name ?? null, after: row.name },
      ip,
    });
    return this.toNode(row);
  }

  async delete(id: number, operator: JwtUserPayload, ip: string) {
    // 规则 F2：有子分类不可删（先清子类）；被商品引用不可删（M2 商品表落地后 DB 外键会兜底）
    const childCount = await this.prisma.category.count({ where: { parentId: BigInt(id) } });
    if (childCount > 0) {
      throw new BizException(
        ERR.PRODUCT.CATEGORY_HAS_CHILDREN,
        '该分类下存在子分类，请先删除子分类',
      );
    }
    const row = await guardDb(
      () => this.prisma.category.delete({ where: { id: BigInt(id) } }),
      {
        notFound: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '分类不存在或已被删除' },
        // 并发窗口兜底：删大类的同时有人给它加了子分类（FK RESTRICT），或 M2 后被商品引用
        fk: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '该分类正在被使用，无法删除' },
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.CATEGORY_DELETE,
      targetId: row.id,
      targetDesc: `分类 ${row.name}`,
      ip,
    });
    return { success: true as const };
  }

  private toNode(r: {
    id: bigint;
    name: string;
    parentId: bigint | null;
    sortOrder: number;
    createdAt: Date;
  }): CategoryNode {
    return {
      id: Number(r.id),
      name: r.name,
      sortOrder: r.sortOrder,
      children: [],
    };
  }
}
