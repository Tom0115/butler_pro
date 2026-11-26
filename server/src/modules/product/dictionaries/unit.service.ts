import { Injectable } from '@nestjs/common';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { toWireId, toDbId } from '../../../common/utils/wire-id.js';
import { ERR, LOG_ACTIONS, LOG_MODULES, UNIT_STATUS, UNIT_STATUS_NAMES, UNIT_UPDATE_FIELDS } from '@butler/api-contracts';
import type {
  UnitBatchDeleteResult,
  UnitBatchIdsDto,
  UnitBatchStatusDto,
  UnitBatchStatusResult,
  UnitCreateDto,
  UnitDetailQuery,
  UnitDto,
  UnitIdDto,
  UnitListQuery,
  UnitOptionsQuery,
  UnitUpdateDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { containsPattern } from '../../../common/utils/like-escape.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { runRowDelete } from '../../../common/crud/row-delete.js';
import { runBatchStatus } from '../../../common/crud/batch-status.js';
import { runBatchDelete } from '../../../common/crud/batch-delete.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { type CasDomain, type CasPatch, casAuditDetail, changedKeys, updateWithCas } from '../../../common/crud/cas.js';

const UNIT_CAS: CasDomain = {
  domain: 'unit',
  notFound: { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '单位不存在或已被删除' },
  conflict: { code: ERR.PRODUCT.UNIT_VERSION_CONFLICT, message: '该单位已被他人修改，请刷新后重试' },
};

type UnitCasPatch = CasPatch<Prisma.UnitUpdateManyMutationInput>;

const UNIT_DUP_CREATE_MESSAGE =
  '单位名称已存在；若属已停用的单位，请在单位管理中取消「隐藏停用单位」后启用';
const UNIT_DUP_UPDATE_MESSAGE =
  '单位名称已存在（停用档同样占用名称）；请换一个名称，或到单位管理核对同名档案';

type UnitAuditRow = { name: string; status: string };

function unitAuditSnapshot(row: UnitAuditRow): Record<string, unknown> {
  return { name: row.name, status: row.status };
}

type UnitDeleteBeforeRow = UnitAuditRow & { version: number };

type UnitPageRow = {
  id: bigint | null;
  name: string;
  status: string;
  version: number;
  createdAt: Date;
  total_count: bigint | number;
};

@Injectable()
export class UnitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
  ) {}

  async list(query: UnitListQuery) {
    const conds: Prisma.Sql[] = [];
    if (query.status) conds.push(Prisma.sql`status = ${query.status}::"UnitStatus"`);
    if (query.keyword) {
      const pattern = containsPattern(query.keyword);
      conds.push(Prisma.sql`name ILIKE ${pattern}`);
    }
    const whereSql =
      conds.length > 0 ? Prisma.sql`WHERE ${Prisma.join(conds, ' AND ')}` : Prisma.empty;
    const skip = (query.page - 1) * query.pageSize;
    const rows = await this.prisma.$queryRaw<UnitPageRow[]>(Prisma.sql`
      SELECT p.*, c.total_count
      FROM (SELECT count(*) AS total_count FROM units ${whereSql}) c
      LEFT JOIN (
        SELECT id, name, status::text AS status, version, created_at AS "createdAt"
        FROM units
        ${whereSql}
        ORDER BY id DESC
        LIMIT ${query.pageSize} OFFSET ${skip}
      ) p ON true
    `);
    const total = Number(rows[0]?.total_count ?? 0);
    return {
      list: rows
        .filter((r): r is UnitPageRow & { id: bigint } => r.id != null)
        .map((r) => this.toDto(r)),
      total,
    };
  }

  async detail(query: UnitDetailQuery): Promise<UnitDto> {
    const row = await this.prisma.unit.findUnique({
      where: { id: toDbId(query.id) },
      select: { id: true, name: true, status: true, version: true, createdAt: true },
    });
    if (!row) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
    return this.toDto(row);
  }

  async create(dto: UnitCreateDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.PRODUCT.UNIT_EXISTS, message: UNIT_DUP_CREATE_MESSAGE }, context: 'unitCreate' },
      async (tx) => {
          const row = await tx.unit.create({
            data: { name: dto.name, nameNorm: normalizeForDup(dto.name) },
          });
          await this.opLog.log(
            {
              userId: operator.id,
              username: operator.username,
              module: LOG_MODULES.PRODUCT,
              action: LOG_ACTIONS.UNIT_CREATE,
              targetId: row.id,
              targetDesc: `单位 ${row.name}`,
              detail: { snapshot: unitAuditSnapshot(row) },
            },
            { tx },
          );
          return this.toDto(row);
      },
    );
  }

  async update(dto: UnitUpdateDto, operator: AuthUser) {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.PRODUCT.UNIT_EXISTS, message: UNIT_DUP_UPDATE_MESSAGE }, context: 'unitUpdate' },
      async (tx) => {
        const outcome = await updateWithCas({
          domain: UNIT_CAS,
          id: toDbId(dto.id),
          expectedVersion: dto.version,
          loadBefore: () =>
            tx.unit.findUnique({
              where: { id: toDbId(dto.id) },
              select: { id: true, name: true, status: true, version: true, createdAt: true },
            }),
          buildPatch: (b): UnitCasPatch => {
            const changedFields = changedKeys(UNIT_UPDATE_FIELDS, dto, b);
            const next: UnitCasPatch = {};
            if (changedFields.has('name')) {
              next.name = dto.name;
              next.nameNorm = normalizeForDup(dto.name);
            }
            if (changedFields.has('status')) next.status = dto.status;
            return next;
          },
          update: (where, data) => tx.unit.updateManyAndReturn({ where, data }),
          reload: () => tx.unit.findUnique({ where: { id: toDbId(dto.id) }, select: { version: true } }),
        });
        if (!outcome.changed) return this.toDto(outcome.before);
        const { before, row, patch } = outcome;
        const changedFields = UNIT_UPDATE_FIELDS.filter((k) => k in patch);
        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.UNIT_UPDATE,
            targetId: row.id,
            targetDesc: `单位 ${row.name}`,
            detail: casAuditDetail(before, row, changedFields),
          },
          { tx },
        );
        return this.toDto(row);
      },
    );
  }
  async delete(dto: UnitIdDto, operator: AuthUser) {
    return runRowDelete<UnitDeleteBeforeRow>({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      cas: UNIT_CAS,
      id: dto.id,
      version: dto.version,
      context: 'unitDelete',
      label: '单位',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_DELETE,
      inUseCode: ERR.PRODUCT.IN_USE,
      inUseRaceMessage: '删除瞬间有商品挂上了该单位，本次未删除，请刷新后重试',
      inUseMessage: () => '该单位已被商品引用，无法删除',
      loadBefore: (tx): Promise<UnitDeleteBeforeRow | null> =>
        tx.unit.findUnique({
          where: { id: toDbId(dto.id) },
          select: { name: true, status: true, version: true },
        }),
      snapshot: unitAuditSnapshot,
      inUseReason: async (tx, id) =>
        (await tx.product.findFirst({ where: { unitId: id }, select: { id: true } })) !== null
          ? '已被商品引用'
          : null,
      deleteRow: async (tx, id, version) =>
        (await tx.unit.deleteMany({ where: { id, version } })).count,
      reloadVersion: () =>
        this.prisma.unit.findUnique({ where: { id: toDbId(dto.id) }, select: { version: true } }),
    });
  }
  async batchStatus(
    dto: UnitBatchStatusDto,
    operator: AuthUser,
  ): Promise<UnitBatchStatusResult> {
    return runBatchStatus({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      status: dto.status,
      statusLabel: UNIT_STATUS_NAMES[dto.status],
      context: 'unitBatchStatus',
      label: '单位',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_BATCH_STATUS,
      markChanged: (tx, ids, status) =>
        tx.unit.updateManyAndReturn({
          where: { id: { in: ids }, status: { not: status } },
          data: { status, version: { increment: 1 } },
          select: { id: true },
        }),
      findExisting: (tx, rest) =>
        tx.unit.findMany({ where: { id: { in: rest } }, select: { id: true } }),
    });
  }
  async batchDelete(
    dto: UnitBatchIdsDto,
    operator: AuthUser,
  ): Promise<UnitBatchDeleteResult> {
    return runBatchDelete({
      prisma: this.prisma,
      opLog: this.opLog,
      operator,
      ids: dto.ids,
      context: 'unitBatchDelete',
      label: '单位',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.UNIT_BATCH_DELETE,
      table: 'units',
      inUseCode: ERR.PRODUCT.IN_USE,
      inUseRaceMessage: '删除瞬间有商品挂上了引用，本次未删除任何单位，请刷新后重试',
      listNames: (ids) =>
        this.prisma.unit.findMany({
          where: { id: { in: ids } },
          select: { id: true, name: true },
        }),
      inUseReasons: (ids, tx) => this.findInUseReasons(ids, tx),
      deleteRows: async (tx, ids) =>
        (await tx.unit.deleteMany({ where: { id: { in: ids } } })).count,
    });
  }

  private async findInUseReasons(
    ids: bigint[],
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await db.product.groupBy({
      by: ['unitId'],
      where: { unitId: { in: ids } },
      _count: { _all: true },
    });
    return new Map(
      rows
        .filter((r): r is typeof r & { unitId: bigint } => r.unitId !== null)
        .map((r) => [toWireId(r.unitId), '已被商品引用']),
    );
  }
  async options(query: UnitOptionsQuery) {
    const and: Prisma.UnitWhereInput[] = [];
    if (!query.includeDisabled) {
      const statusOr: Prisma.UnitWhereInput[] = [{ status: UNIT_STATUS.ENABLED }];
      if (query.selectedIds?.length) {
        statusOr.push({ id: { in: query.selectedIds.map((v) => toDbId(v)) } });
      }
      and.push({ OR: statusOr });
    }
    const rows = await this.prisma.unit.findMany({
      where: and.length > 0 ? { AND: and } : {},
      orderBy: { id: 'asc' },
      select: { id: true, name: true, status: true },
    });
    return {
      list: rows.map((r) => ({
        id: toWireId(r.id),
        name: r.name,
        status: r.status as UnitDto['status'],
      })),
    };
  }

  private toDto(r: {
    id: bigint;
    name: string;
    status: string;
    version: number;
    createdAt: Date;
  }): UnitDto {
    return {
      id: toWireId(r.id),
      name: r.name,
      status: r.status as UnitDto['status'],
      version: r.version,
      createdAt: formatDateTime(r.createdAt),
    };
  }
}
