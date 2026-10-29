import { Injectable } from '@nestjs/common';
import { ERR, LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { UnitCreateDto, UnitDto, UnitListQuery, UnitUpdateDto } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { archiveKeywordWhere, refineNameConflict } from './master-data-name.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';

/**
 * 单位档案（REQUIREMENTS 5.5）：CRUD + 录商品表单选项。2026-10-25 从 master-data.service
 * 拆出（品牌 2026-10-24 先行拆至 MasterDataBrandService），master-data.service 至此退役，
 * 品牌/单位/分类三域 service 平级。展示序 = id 升序（sortOrder 已砍）：单位为短下拉，
 * 顺序不承载查找效率且无维护路径，max+1 追加 ≡ id 序。唯一性由 DB unique 索引兜底
 * （规则 B7）：前置查重仅是快路径提示，并发窗口内 P2002/P2025 由 guardDb 统一翻译为业务错误。
 *
 * 写语义与品牌对齐（2026-10-29，见 docs/conventions/api.md「档案域写语义」）：
 * 编辑/行内启停带 version CAS（整型 version 自增，禁 updated_at 当令牌，坑 74）；
 * 删除带可选 version（看到即删）；删除仍**不是**幂等语义（品牌幂等是历史例外，不外扩）。
 */
@Injectable()
export class MasterDataUnitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async unitList(query: UnitListQuery) {
    const rows = await this.prisma.unit.findMany({
      // 搜索忽略大小写 + 转义 %/_：与品牌/分类共用 master-data-name.archiveKeywordWhere
      // （此前本处直接拼 keyword，搜 % 命中全表）
      where: archiveKeywordWhere(query.keyword),
      orderBy: { id: 'asc' },
      // 只取 DTO 用到的列（表里还有 creator_id/updated_at 等）
      select: { id: true, name: true, status: true, version: true, createdAt: true },
    });
    return { list: rows.map((r) => this.toUnitDto(r)) };
  }

  // create 不收 status（契约层已拆成 UnitCreateDto）：新建恒为启用，
  // 此前共用 save schema 时传了 status 会被静默丢弃，契约与服务口径不一致
  async unitCreate(dto: UnitCreateDto, operator: JwtUserPayload, ip: string) {
    const row = await guardDb(
      () =>
        this.prisma.unit.create({
          data: { name: dto.name },
        }),
      { unique: { code: ERR.PRODUCT.UNIT_EXISTS, message: '单位名称已存在' }, context: 'unitCreate' },
    ).catch((e) => refineNameConflict(this.prisma, 'unit', '单位', dto.name, e));
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_CREATE,
      targetId: row.id,
      targetDesc: `单位 ${row.name}`,
      ip,
    });
    return this.toUnitDto(row);
  }

  async unitUpdate(id: number, dto: UnitUpdateDto, operator: JwtUserPayload, ip: string) {
    // before 取改前快照：既供 opLog，也提前判存在（省一次 CAS 后的二义回查）
    const before = await this.prisma.unit.findUnique({
      where: { id: BigInt(id) },
      select: { name: true, status: true },
    });
    if (!before) {
      throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
    }
    // 乐观锁 CAS（坑 74：禁把秒级 updated_at 当并发令牌，用整型 version）：
    // updateMany 支持复合 where（{id, version}），行匹配才写并把 version 自增；
    // count=0 说明行已删或 version 陈旧（并发改动），随后回查区分两种语义。
    const result = await guardDb(
      () =>
        this.prisma.unit.updateMany({
          where: { id: BigInt(id), version: dto.version },
          // status 缺省 = 不改动（停用/启用走行内开关）
          data: { name: dto.name, status: dto.status, version: { increment: 1 } },
        }),
      {
        unique: { code: ERR.PRODUCT.UNIT_EXISTS, message: '单位名称已存在' },
        context: 'unitUpdate',
      },
    ).catch((e) => refineNameConflict(this.prisma, 'unit', '单位', dto.name, e, BigInt(id)));

    if (result.count === 0) {
      // count=0 二义：行已被删（NOT_FOUND）或 version 与库内不一致（并发丢失更新）
      const exists = await this.prisma.unit.findUnique({
        where: { id: BigInt(id) },
        select: { id: true },
      });
      if (!exists) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
      throw new BizException(
        ERR.PRODUCT.UNIT_VERSION_CONFLICT,
        '该单位已被他人修改，请刷新后重试',
      );
    }

    // 回读写入后的最新行（含自增后的 version）供 DTO 与日志
    const row = await this.prisma.unit.findUnique({ where: { id: BigInt(id) } });
    if (!row) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_UPDATE,
      targetId: row.id,
      targetDesc: `单位 ${row.name}`,
      detail: {
        before: before.name,
        after: row.name,
        ...(before.status !== row.status
          ? { statusBefore: before.status, statusAfter: row.status }
          : {}),
      },
      ip,
    });
    return this.toUnitDto(row);
  }

  async unitDelete(
    id: number,
    version: number | undefined,
    operator: JwtUserPayload,
    ip: string,
  ) {
    // 先读一次（取 name/status 供审计，兼判存在性）。单位删除**不**照抄品牌幂等：
    // 单位单价低、误删可重建，口径与商品/客户/分类一致（不存在 → NOT_FOUND）
    const before = await this.prisma.unit.findUnique({
      where: { id: BigInt(id) },
      select: { name: true, status: true },
    });
    if (!before) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');

    // 规则 D2：被商品引用不可删（商品表 M2 落地，应用层显式拦截给出可读文案）。
    // 只判「有无引用」（findFirst 命中即停），不做全量 count（P1 对齐品牌）
    const referenced = await this.prisma.product.findFirst({
      where: { unitId: BigInt(id) },
      select: { id: true },
    });
    if (referenced) {
      throw new BizException(ERR.PRODUCT.IN_USE, '该单位已被商品引用，无法删除');
    }

    // 乐观锁 + 并发兜底：带 version 时 CAS 删除（deleteMany where id+version）；
    // 计数为 0 再区分「并发已删」与「版本已变(冲突)」；FK Restrict 兜并发挂商品。
    const result = await guardDb(
      () =>
        this.prisma.unit.deleteMany({
          where: { id: BigInt(id), ...(version != null ? { version } : {}) },
        }),
      {
        // 并发兜底：删除瞬间有商品挂上该单位（FK Restrict）
        fk: { code: ERR.PRODUCT.IN_USE, message: '该单位正在被使用，无法删除' },
        context: 'unitDelete',
      },
    );
    if (result.count === 0) {
      const still = await this.prisma.unit.findUnique({
        where: { id: BigInt(id) },
        select: { id: true },
      });
      // 与品牌不同：并发窗口内已被删也报 NOT_FOUND（非幂等口径，见头注）
      if (!still) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
      throw new BizException(
        ERR.PRODUCT.UNIT_VERSION_CONFLICT,
        '该单位已被他人修改，请刷新后重试',
      );
    }

    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_DELETE,
      targetId: BigInt(id),
      targetDesc: `单位 ${before.name}`,
      // 删除后行已不存在，审计只能靠日志留档（此前漏记 detail）
      detail: { name: before.name, status: before.status },
      ip,
    });
    return { success: true as const };
  }

  // 返回全量（含停用，item 带 status），停用项由前端灰显禁选——与 brandOptions 同因：
  // 编辑已挂停用单位的商品时选项缺失会被表单 watcher 误清 unitId
  async unitOptions() {
    const rows = await this.prisma.unit.findMany({
      orderBy: { id: 'asc' },
      select: { id: true, name: true, status: true },
    });
    return {
      list: rows.map((r) => ({
        id: Number(r.id),
        name: r.name,
        status: r.status as UnitDto['status'],
      })),
    };
  }

  private toUnitDto(r: {
    id: bigint;
    name: string;
    status: string;
    version: number;
    createdAt: Date;
  }): UnitDto {
    return {
      id: Number(r.id),
      name: r.name,
      status: r.status as UnitDto['status'],
      version: r.version,
      createdAt: formatDateTime(r.createdAt),
    };
  }
}
