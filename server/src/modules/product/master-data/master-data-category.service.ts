import { Injectable } from '@nestjs/common';
import {
  CATEGORY_MAX_LEVEL,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  nameMatchKey,
} from '@butler/api-contracts';
import type {
  CategoryNode,
  CategorySaveDto,
  CategorySortDto,
  CategoryTreeQuery,
  CategoryUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { archiveKeywordWhere } from './master-data-name.js';

/**
 * 商品分类：多级树、5 级封顶（REQUIREMENTS 5.6）。
 * 唯一性三层防线（与品牌/单位口径对齐）：服务层同父级忽略大小写预检（"PC"/"pc" 视为重名）
 * + DB 精确部分唯一索引（一级名全局唯一 / 非一级名同父唯一）
 * + LOWER(name) 函数部分唯一索引兜并发大小写变体窗口（规则 B7）。
 * 深度封顶与防环由服务层在建档/移动时强校验；删除保护：有子分类不可删（D2）。
 */
@Injectable()
export class MasterDataCategoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  // 平铺返回（含 parentId），前端按 parentId 组树
  async tree(query: CategoryTreeQuery) {
    const all = await this.prisma.category.findMany({
      // 搜索忽略大小写 + 转义 %/_：与品牌/单位共用 master-data-name.archiveKeywordWhere
      // （当前 UI 为内存过滤，此参数仅供 API 直调，中文关键字行为不变）
      where: archiveKeywordWhere(query.keyword),
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
    return { list: all.map((r) => this.toNode(r)) };
  }

  async create(dto: CategorySaveDto, operator: JwtUserPayload, ip: string) {
    let parentName: string | null = null;
    if (dto.parentId != null) {
      const parent = await this.prisma.category.findUnique({
        where: { id: BigInt(dto.parentId) },
      });
      if (!parent) {
        throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '上级分类不存在');
      }
      const parentDepth = await this.depthOf(parent.id);
      if (parentDepth + 1 > CATEGORY_MAX_LEVEL) {
        throw new BizException(
          ERR.PRODUCT.CATEGORY_LEVEL_EXCEEDED,
          `分类最多 ${CATEGORY_MAX_LEVEL} 级`,
        );
      }
      parentName = parent.name;
    }
    await this.assertSiblingNameAvailable(dto.name, dto.parentId);
    const parentId = dto.parentId != null ? BigInt(dto.parentId) : null;
    // 排序口径与品牌/单位统一：缺省追加同级末位（同级 max+1），不打扰已排好的顺序
    const maxSort = await this.prisma.category.aggregate({
      where: { parentId },
      _max: { sortOrder: true },
    });
    const row = await guardDb(
      () =>
        this.prisma.category.create({
          data: {
            name: dto.name,
            parentId,
            sortOrder: dto.sortOrder ?? (maxSort._max.sortOrder ?? 0) + 1,
          },
        }),
      {
        unique: { code: ERR.PRODUCT.NAME_DUPLICATED, message: '同级下已存在同名分类' },
        // 并发窗口兜底：上级在校验与写入之间被删（FK Restrict → P2003），不裸抛 500（B7）
        fk: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '上级分类不存在' },
        context: 'categoryCreate',
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.CATEGORY_CREATE,
      targetId: row.id,
      targetDesc: `分类 ${row.name}${dto.parentId != null ? `（上级：${parentName}）` : '（一级）'}`,
      ip,
    });
    return this.toNode(row);
  }

  // 只收 dto（2026-10-29）：id 来自 `CategoryUpdateSchema`。此前参数类型写 CategorySaveDto
  // （不含 id），控制器却传 CategoryUpdateDto——多出来的 id 被结构化类型"吃掉"，两个来源
  // 长期共存且编译器不报。
  async update(dto: CategoryUpdateDto, operator: JwtUserPayload, ip: string) {
    const before = await this.prisma.category.findUnique({ where: { id: BigInt(dto.id) } });
    if (!before) {
      throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '分类不存在或已被删除');
    }
    // 层级变更校验（防自挂/防环/深度封顶）；未变更时不动 parentId
    const parentChanged =
      (dto.parentId === null) !== (before.parentId === null) ||
      (dto.parentId !== null &&
        before.parentId !== null &&
        Number(before.parentId) !== dto.parentId);
    if (parentChanged) {
      if (dto.parentId != null) {
        if (Number(before.id) === dto.parentId) {
          throw new BizException(ERR.PRODUCT.CATEGORY_LEVEL_EXCEEDED, '上级分类不能选择自己');
        }
        const parent = await this.prisma.category.findUnique({
          where: { id: BigInt(dto.parentId) },
        });
        if (!parent) {
          throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '上级分类不存在');
        }
        // 防环：沿目标上级的祖先链走，出现自己 = 移到了自己的子孙下
        let cursor: { id: bigint; parentId: bigint | null } | null = parent;
        for (let i = 0; i < CATEGORY_MAX_LEVEL && cursor; i++) {
          if (cursor.id === before.id) {
            throw new BizException(
              ERR.PRODUCT.CATEGORY_LEVEL_EXCEEDED,
              '不能移动到自己的子分类下',
            );
          }
          if (cursor.parentId == null) break;
          cursor = await this.prisma.category.findUnique({
            where: { id: cursor.parentId },
          });
        }
        // 深度：移动后最深链 = 上级深度 + 1 + 自身子树深度
        const parentDepth = await this.depthOf(parent.id);
        const subDepth = await this.subtreeDepthOf(before.id);
        if (parentDepth + 1 + subDepth > CATEGORY_MAX_LEVEL) {
          throw new BizException(
            ERR.PRODUCT.CATEGORY_LEVEL_EXCEEDED,
            `分类最多 ${CATEGORY_MAX_LEVEL} 级，移动后该分支过深`,
          );
        }
      }
    }
    await this.assertSiblingNameAvailable(dto.name, dto.parentId, BigInt(dto.id));
    const row = await guardDb(
      () =>
        this.prisma.category.update({
          where: { id: BigInt(dto.id) },
          data: {
            name: dto.name,
            sortOrder: dto.sortOrder,
            ...(parentChanged
              ? { parentId: dto.parentId != null ? BigInt(dto.parentId) : null }
              : {}),
          },
        }),
      {
        unique: { code: ERR.PRODUCT.NAME_DUPLICATED, message: '同级下已存在同名分类' },
        notFound: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '分类不存在或已被删除' },
        // 并发窗口兜底：移动目标上级在校验与写入之间被删（FK Restrict → P2003），不裸抛 500（B7）
        fk: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '上级分类不存在' },
        context: 'categoryUpdate',
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.CATEGORY_UPDATE,
      targetId: row.id,
      targetDesc: `分类 ${row.name}`,
      detail: {
        before: before.name,
        after: row.name,
        ...(parentChanged ? { parentMoved: true } : {}),
      },
      ip,
    });
    return this.toNode(row);
  }

  // 同级拖拽排序：ids 为该父级下排序后的全量同级 id，按顺序重写 sortOrder
  async sort(dto: CategorySortDto, operator: JwtUserPayload, ip: string) {
    const rows = await this.prisma.category.findMany({
      where: { id: { in: dto.ids.map((n) => BigInt(n)) } },
      select: { id: true, parentId: true },
    });
    const expectedParent = dto.parentId == null ? null : BigInt(dto.parentId);
    const matches =
      rows.length === dto.ids.length &&
      rows.every((r) => (r.parentId == null ? expectedParent === null : r.parentId === expectedParent));
    if (!matches) {
      throw new BizException(ERR.PRODUCT.CATEGORY_NOT_FOUND, '分类结构已变化，请刷新后重试');
    }
    // guardDb 包在整个批量事务外层：内部任一 update 撞 P2025（分类被并发删除）时，
    // 事务以第一个错误整体失败，在此统一翻译，不裸抛 500
    await guardDb(
      () =>
        this.prisma.$transaction(
          dto.ids.map((id, i) =>
            this.prisma.category.update({
              where: { id: BigInt(id) },
              data: { sortOrder: i + 1 },
            }),
          ),
        ),
      {
        notFound: {
          code: ERR.PRODUCT.CATEGORY_NOT_FOUND,
          message: '分类结构已变化，请刷新后重试',
        },
        context: 'categorySort',
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.CATEGORY_SORT,
      targetId: expectedParent ?? 0n,
      targetDesc: `分类排序（${dto.ids.length} 项）`,
      detail: { parentId: dto.parentId, ids: dto.ids },
      ip,
    });
    return { success: true as const };
  }

  async delete(id: number, operator: JwtUserPayload, ip: string) {
    // 规则 D2：有子分类不可删（先清子类）；被商品引用不可删（DB 外键 RESTRICT 兜底）
    const childCount = await this.prisma.category.count({ where: { parentId: BigInt(id) } });
    if (childCount > 0) {
      throw new BizException(
        ERR.PRODUCT.CATEGORY_HAS_CHILDREN,
        '该分类下存在子分类，请先删除子分类',
      );
    }
    const row = await guardDb(
      () =>
        this.prisma.category.delete({ where: { id: BigInt(id) } }),
      {
        notFound: { code: ERR.PRODUCT.CATEGORY_NOT_FOUND, message: '分类不存在或已被删除' },
        // 并发窗口兜底：删分类的同时被商品引用（FK RESTRICT）。引用冲突应报 IN_USE，
        // 不是 NOT_FOUND（此前误映射成 CATEGORY_NOT_FOUND，码与文案不符）
        fk: { code: ERR.PRODUCT.IN_USE, message: '该分类正在被使用，无法删除' },
        context: 'categoryDelete',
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

  /** 同父级忽略大小写重名预检（与品牌/单位防线对齐）：预检拦串行场景的大小写变体
   *  （"PC"/"pc"），并发窗口由 LOWER(name) 唯一索引兜底（B7）。
   *  2026-10-25 P2 两段式：DB insensitive 快路径 → miss 后拉同父级 nameMatchKey
   *  归一兜底（存量脏档名带零宽等不可见字符，DB equals 匹配不上）。
   *  parentId 为目标父级（null = 一级，查全域）；excludeId 供编辑时排除自身 */
  private async assertSiblingNameAvailable(
    name: string,
    parentId: number | null,
    excludeId?: bigint,
  ): Promise<void> {
    const notSelf = excludeId != null ? { id: { not: excludeId } } : {};
    const dup = await this.prisma.category.findFirst({
      where: {
        parentId: parentId != null ? BigInt(parentId) : null,
        name: { equals: name, mode: 'insensitive' },
        ...notSelf,
      },
      select: { id: true },
    });
    if (dup) {
      throw new BizException(ERR.PRODUCT.NAME_DUPLICATED, '同级下已存在同名分类');
    }
    const siblings = await this.prisma.category.findMany({
      where: { parentId: parentId != null ? BigInt(parentId) : null, ...notSelf },
      select: { name: true },
    });
    const key = nameMatchKey(name);
    if (siblings.some((s) => nameMatchKey(s.name) === key)) {
      throw new BizException(ERR.PRODUCT.NAME_DUPLICATED, '同级下已存在同名分类');
    }
  }

  // 节点深度（一级 = 1）：沿父链上溯，层级封顶保证循环有限
  private async depthOf(id: bigint): Promise<number> {
    let depth = 1;
    let currentId: bigint | null = id;
    for (let i = 0; i < CATEGORY_MAX_LEVEL && currentId != null; i++) {
      const row: { parentId: bigint | null } | null = await this.prisma.category.findUnique({
        where: { id: currentId },
        select: { parentId: true },
      });
      if (!row || row.parentId == null) return depth;
      depth += 1;
      currentId = row.parentId;
    }
    return depth;
  }

  // 子树相对深度（叶子 = 0）：逐层下探，层级封顶保证循环有限
  private async subtreeDepthOf(id: bigint): Promise<number> {
    let frontier: bigint[] = [id];
    let depth = 0;
    for (let i = 0; i < CATEGORY_MAX_LEVEL && frontier.length; i++) {
      const children = await this.prisma.category.findMany({
        where: { parentId: { in: frontier } },
        select: { id: true },
      });
      frontier = children.map((c) => c.id);
      if (frontier.length) depth += 1;
    }
    return depth;
  }

  private toNode(r: {
    id: bigint;
    parentId: bigint | null;
    name: string;
    sortOrder: number;
  }): CategoryNode {
    return {
      id: Number(r.id),
      parentId: r.parentId != null ? Number(r.parentId) : null,
      name: r.name,
      sortOrder: r.sortOrder,
    };
  }
}
