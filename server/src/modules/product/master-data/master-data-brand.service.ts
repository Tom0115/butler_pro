import { Injectable } from '@nestjs/common';
import { BRAND_STATUS, ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type {
  BrandDto,
  BrandEnsureDto,
  BrandEnsureResult,
  BrandListQuery,
  BrandSaveDto,
  BrandUpdateDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { isPrismaKnownError, PRISMA_CODES } from '../../../common/prisma/prisma-codes.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import { buildSearchText } from '../../../common/utils/search-text.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { assertNameAvailable, disabledMessage, findMasterDataByName } from './master-data-name.js';
import { productSearchTextUpdate } from '../brand/brand-rescore.js';
import { splitAliasColumn } from '../item/product-data.js';

/**
 * 品牌档案（2026-10-24 从 master-data.service 拆出）：CRUD + 录表单选项 + 联想随手建。
 * 忽略大小写的名匹配统一走 master-data-name.ts 原语（与单位预检/商品导入解析同一份实现）。
 * 业务不变式由 e2e brand-rules 看守（改名联动 searchText 重算 / 快照冻结 / 停用引用
 * 语义 / 删除双防线 / ensure 幂等）。
 */
@Injectable()
export class MasterDataBrandService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async brandList(query: BrandListQuery) {
    const rows = await this.prisma.brand.findMany({
      // 搜索忽略大小写：与查重口径一致（Chint 搜得到 chint）。关键字转义 %/_/\\
      // （否则输入一个 % 命中全部）；Prisma 的 contains 生成 ILIKE，反斜杠即默认转义符
      where: query.keyword
        ? { name: { contains: escapeLikePattern(query.keyword), mode: 'insensitive' } }
        : undefined,
      orderBy: { id: 'asc' },
      // 只取 DTO 用到的列（表里还有 creator_id/updated_at 等，全字段拉取纯属浪费）
      select: { id: true, name: true, status: true, remark: true, createdAt: true },
    });
    return { list: rows.map((r) => this.toBrandDto(r)) };
  }

  async brandCreate(dto: BrandSaveDto, operator: JwtUserPayload, ip: string) {
    await assertNameAvailable(this.prisma, 'brand', '品牌', dto.name);
    const row = await guardDb(
      () =>
        this.prisma.brand.create({
          data: {
            name: dto.name,
            // 建档时空备注与不填等价，统一落 null（契约 nullableTextField 会把空串归一成 null）
            remark: dto.remark ?? null,
            creatorId: BigInt(operator.sub),
          },
        }),
      { unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: '品牌名称已存在' }, context: 'brandCreate' },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_CREATE,
      targetId: row.id,
      targetDesc: `品牌 ${row.name}`,
      ip,
    });
    return this.toBrandDto(row);
  }

  async brandUpdate(id: number, dto: BrandUpdateDto, operator: JwtUserPayload, ip: string) {
    await assertNameAvailable(this.prisma, 'brand', '品牌', dto.name, BigInt(id));

    // 品牌名是商品 search_text 的成分（5.4）：改名与全部引用商品的搜索重算必须在同一
    // 事务——任一失败整体回滚，杜绝"品牌已改新名、商品还搜旧名"的不一致窗口（不会自愈）。
    // 改名判定必须对着最新已提交名做：先 FOR UPDATE 锁行再读快照——若快照读在事务外，
    // "提交与原名相同的名字"撞上并发改名会误判未改名而跳过重算，留下名字与搜索文本不一致
    const { row, before, rescored } = await this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ name: string; status: string }>>`
        SELECT name, status::text AS status FROM brands WHERE id = ${BigInt(id)} FOR UPDATE
      `;
      if (locked.length === 0) {
        throw new BizException(ERR.PRODUCT.BRAND_NOT_FOUND, '品牌不存在或已被删除');
      }
      const before = locked[0];
      const nameChanged = before.name !== dto.name;
      const row = await guardDb(
        () =>
          tx.brand.update({
            where: { id: BigInt(id) },
            // status 缺省 = 不改动（停用/启用走行内开关，不强制全量提交）；
            // remark 同理：undefined = 不改动，显式 null = 清空（2026-10-26 支持备注清空）
            data: {
              name: dto.name,
              remark: dto.remark,
              status: dto.status,
            },
          }),
        {
          unique: { code: ERR.PRODUCT.BRAND_EXISTS, message: '品牌名称已存在' },
          notFound: { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '品牌不存在或已被删除' },
          context: 'brandUpdate',
        },
      );
      if (!nameChanged) return { row, before, rescored: 0 };
      const products = await tx.product.findMany({
        where: { brandId: BigInt(id) },
        select: { id: true, code: true, name: true, spec: true, aliases: true },
      });
      // 一条 UPDATE ... FROM (VALUES ...) 刷完全部引用商品（见 brand-rescore.ts 说明）；
      // 行被并发删除时由 WHERE p.id 自然跳过，不让整个改名事务炸掉
      const updateSql = productSearchTextUpdate(
        products.map((p) => ({
          id: p.id,
          searchText: buildSearchText({
            name: p.name,
            code: p.code,
            spec: p.spec,
            brandName: row.name,
            aliases: splitAliasColumn(p.aliases),
          }),
        })),
      );
      if (updateSql) await tx.$executeRaw(updateSql);
      return { row, before, rescored: products.length };
    });

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_UPDATE,
      targetId: row.id,
      targetDesc: `品牌 ${row.name}`,
      detail: {
        before: before.name,
        after: row.name,
        rescoredProducts: rescored,
        ...(before.status !== row.status
          ? { statusBefore: before.status, statusAfter: row.status }
          : {}),
      },
      ip,
    });
    return this.toBrandDto(row);
  }

  async brandDelete(id: number, operator: JwtUserPayload, ip: string) {
    // 规则 D2：被商品引用不可删（商品表 M2 落地，应用层显式拦截给出可读文案）
    const refCount = await this.prisma.product.count({ where: { brandId: BigInt(id) } });
    if (refCount > 0) {
      throw new BizException(
        ERR.PRODUCT.IN_USE,
        `该品牌已被 ${refCount} 个商品引用，无法删除`,
      );
    }
    const row = await guardDb(
      () => this.prisma.brand.delete({ where: { id: BigInt(id) } }),
      {
        notFound: { code: ERR.PRODUCT.BRAND_NOT_FOUND, message: '品牌不存在或已被删除' },
        // 并发兜底：删除瞬间有商品挂上该品牌（FK Restrict）
        fk: { code: ERR.PRODUCT.IN_USE, message: '该品牌正在被使用，无法删除' },
        context: 'brandDelete',
      },
    );
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.BRAND_DELETE,
      targetId: row.id,
      targetDesc: `品牌 ${row.name}`,
      ip,
    });
    return { success: true as const };
  }

  // 返回全量（含停用，item 带 status）：停用品牌由前端灰显禁选——
  // 若此处过滤，编辑已挂停用品牌的商品时选项缺失会被表单误清 brandId。
  // 不设 take 上限：录商品表单一次拉全量本地过滤，设上限会让排在后面的品牌选不到也搜不到
  async brandOptions(keyword?: string) {
    const rows = await this.prisma.brand.findMany({
      // 搜索忽略大小写：与 brandList/查重同一口径，关键字同样转义 %/_/\\
      where: keyword
        ? { name: { contains: escapeLikePattern(keyword), mode: 'insensitive' } }
        : undefined,
      orderBy: { id: 'asc' },
      select: { id: true, name: true, status: true },
    });
    // BigInt → Number（BigInt 无法 JSON 序列化，契约 id 为 number）；status 收窄成域枚举，
    // 避免把 Prisma 的 string 当域值外传（契约是 z.enum，越界值应在服务端就炸而不是漏到前端）
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        name: r.name,
        status: r.status as BrandDto['status'],
      })),
    };
  }

  // 品牌联想随手建：已存在直接返回，不存在则新建并记日志（3.1）。查找忽略大小写防变体重档
  async brandEnsure(dto: BrandEnsureDto, operator: JwtUserPayload, ip: string): Promise<BrandEnsureResult> {
    const existing = await findMasterDataByName(this.prisma, 'brand', dto.name);
    if (existing) {
      this.assertBrandEnabled(existing);
      return { id: Number(existing.id), name: existing.name, created: false };
    }
    try {
      const row = await this.prisma.brand.create({
        data: { name: dto.name, creatorId: BigInt(operator.sub) },
        select: { id: true, name: true },
      });
      await this.opLog.log({
        userId: BigInt(operator.sub),
        username: operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.BRAND_ENSURE,
        targetId: row.id,
        targetDesc: `品牌 ${row.name}（随手建）`,
        ip,
      });
      return { id: Number(row.id), name: row.name, created: true };
    } catch (e) {
      // 并发窗口内另一请求先建：P2002 → 回读已有行（唯一性仍由 DB 唯一索引兜底）。
      // 回读后同样复检停用——极小竞态下也不能把停用品牌挂到新商品上
      if (isPrismaKnownError(e, PRISMA_CODES.UNIQUE)) {
        const row = await findMasterDataByName(this.prisma, 'brand', dto.name);
        if (row) {
          this.assertBrandEnabled(row);
          return { id: Number(row.id), name: row.name, created: false };
        }
      }
      throw e;
    }
  }

  // 停用品牌不得作新引用（e2e brand-rules 看守）：ensure 主路径与 P2002 回读竞态窗口
  // 共用同一判定与文案，防两处漂移出不同语义；文案单源在 master-data-name.ts 的 disabledMessage
  private assertBrandEnabled(row: { name: string; status: string }) {
    if (row.status === BRAND_STATUS.DISABLED) {
      throw new BizException(ERR.PRODUCT.BRAND_DISABLED, disabledMessage('品牌', row.name));
    }
  }

  private toBrandDto(r: {
    id: bigint;
    name: string;
    status: string;
    remark: string | null;
    createdAt: Date;
  }): BrandDto {
    return {
      id: Number(r.id),
      name: r.name,
      status: r.status as BrandDto['status'],
      remark: r.remark,
      createdAt: formatDateTime(r.createdAt),
    };
  }
}
