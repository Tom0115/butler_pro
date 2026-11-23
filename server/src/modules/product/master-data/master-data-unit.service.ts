import { Injectable } from '@nestjs/common';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { toWireId } from '../../../common/utils/wire-id.js';
import { ERR, LOG_ACTIONS, LOG_MODULES, UNIT_STATUS, UNIT_STATUS_NAMES } from '@butler/api-contracts';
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
import { runArchiveDelete, runArchiveBatchStatus, runArchiveBatchDelete } from './archive-write.js';
import { listArchivePage } from './archive-list-page.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { type CasDomain, updateWithCas } from '../../../common/crud/cas.js';
import { unitAuditSnapshot, type UnitDeleteBeforeRow } from './master-data-audit.js';

const UNIT_CAS: CasDomain = {
  domain: 'unit',
  notFound: { code: ERR.PRODUCT.UNIT_NOT_FOUND, message: '单位不存在或已被删除' },
  conflict: { code: ERR.PRODUCT.UNIT_VERSION_CONFLICT, message: '该单位已被他人修改，请刷新后重试' },
};

const UNIT_UPDATE_FIELDS = ['name', 'status'] as const;

const UNIT_DUP_CREATE_MESSAGE =
  '单位名称已存在；若属已停用的单位，请在单位管理中取消「隐藏停用单位」后启用';
const UNIT_DUP_UPDATE_MESSAGE =
  '单位名称已存在（停用档同样占用名称）；请换一个名称，或到单位管理核对同名档案';

type UnitPageRow = {
  id: bigint;
  name: string;
  status: string;
  version: number;
  createdAt: Date;
  total_count: bigint | number;
};

@Injectable()
export class MasterDataUnitService {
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
    const { rows, total } = await listArchivePage<UnitPageRow>({
      db: this.prisma,
      table: 'units',
      selectSql: Prisma.sql`id, name, status::text AS status, version, created_at AS "createdAt"`,
      whereSql,
      page: query.page,
      pageSize: query.pageSize,
    });
    return { list: rows.map((r) => this.toDto(r)), total };
  }

  async detail(query: UnitDetailQuery): Promise<UnitDto> {
    const row = await this.prisma.unit.findUnique({
      where: { id: BigInt(query.id) },
      select: { id: true, name: true, status: true, version: true, createdAt: true },
    });
    if (!row) throw new BizException(ERR.PRODUCT.UNIT_NOT_FOUND, '单位不存在或已被删除');
    return this.toDto(row);
  }

  async create(dto: UnitCreateDto, operator: JwtUserPayload) {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.PRODUCT.UNIT_EXISTS, message: UNIT_DUP_CREATE_MESSAGE }, context: 'unitCreate' },
      async (tx) => {
          const row = await tx.unit.create({
            data: { name: dto.name, nameNorm: normalizeForDup(dto.name) },
          });
          await this.opLog.log(
            {
              userId: BigInt(operator.sub),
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

  async update(dto: UnitUpdateDto, operator: JwtUserPayload) {
    return withWriteTx(
      this.prisma,
      { unique: { code: ERR.PRODUCT.UNIT_EXISTS, message: UNIT_DUP_UPDATE_MESSAGE }, context: 'unitUpdate' },
      async (tx) => {
        const outcome = await updateWithCas({
          domain: UNIT_CAS,
          id: BigInt(dto.id),
          expectedVersion: dto.version,
          loadBefore: () =>
            tx.unit.findUnique({
              where: { id: BigInt(dto.id) },
              select: { id: true, name: true, status: true, version: true, createdAt: true },
            }),
          buildPatch: (b) => ({
            ...(dto.name !== undefined && dto.name !== b.name
              ? { name: dto.name, nameNorm: normalizeForDup(dto.name) }
              : {}),
            ...(dto.status !== undefined && dto.status !== b.status ? { status: dto.status } : {}),
          }),
          update: (where, data) =>
            tx.unit.updateManyAndReturn({
              where,
              data: data as Prisma.UnitUpdateManyMutationInput,
            }),
          reload: () => tx.unit.findUnique({ where: { id: BigInt(dto.id) }, select: { version: true } }),
        });
        if (!outcome.changed) return this.toDto(outcome.before);
        const { before, row, patch } = outcome;
        const changedFields = UNIT_UPDATE_FIELDS.filter((k) => k in patch);
        const beforeSnap: Record<string, unknown> = {};
        const afterSnap: Record<string, unknown> = {};
        for (const key of changedFields) {
          beforeSnap[key] = (before as unknown as Record<string, unknown>)[key];
          afterSnap[key] = (row as unknown as Record<string, unknown>)[key];
        }
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.UNIT_UPDATE,
            targetId: row.id,
            targetDesc: `单位 ${row.name}`,
            detail: { changed: changedFields, before: beforeSnap, after: afterSnap },
          },
          { tx },
        );
        return this.toDto(row);
      },
    );
  }
  async delete(dto: UnitIdDto, operator: JwtUserPayload) {
    return runArchiveDelete<UnitDeleteBeforeRow>({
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
          where: { id: BigInt(dto.id) },
          select: { name: true, status: true, version: true },
        }),
      snapshot: unitAuditSnapshot,
      referenceReason: async (tx, id) =>
        (await tx.product.findFirst({ where: { unitId: id }, select: { id: true } })) !== null
          ? '已被商品引用'
          : null,
      deleteRow: async (tx, id, version) =>
        (await tx.unit.deleteMany({ where: { id, version } })).count,
      reloadVersion: () =>
        this.prisma.unit.findUnique({ where: { id: BigInt(dto.id) }, select: { version: true } }),
    });
  }
  async batchStatus(
    dto: UnitBatchStatusDto,
    operator: JwtUserPayload,
  ): Promise<UnitBatchStatusResult> {
    return runArchiveBatchStatus({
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
      markChanged: (tx, ids) =>
        tx.unit.updateManyAndReturn({
          where: { id: { in: ids }, status: { not: dto.status } },
          data: { status: dto.status, version: { increment: 1 } },
          select: { id: true },
        }),
      findExisting: (tx, rest) =>
        tx.unit.findMany({ where: { id: { in: rest } }, select: { id: true } }),
    });
  }
  async batchDelete(
    dto: UnitBatchIdsDto,
    operator: JwtUserPayload,
  ): Promise<UnitBatchDeleteResult> {
    return runArchiveBatchDelete({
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
      referenceReasons: async (ids) => {
        const rows = await this.prisma.product.groupBy({
          by: ['unitId'],
          where: { unitId: { in: ids } },
          _count: { _all: true },
        });
        return new Map(rows.map((r) => [String(r.unitId), '已被商品引用']));
      },
      refCheck: async (tx, aliveIds) => {
        const rows = await tx.product.groupBy({
          by: ['unitId'],
          where: { unitId: { in: aliveIds } },
          _count: { _all: true },
        });
        return new Map(rows.map((r) => [String(r.unitId), '已被商品引用']));
      },
      deleteRows: async (tx, ids) =>
        (await tx.unit.deleteMany({ where: { id: { in: ids } } })).count,
    });
  }
  async options(query: UnitOptionsQuery) {
    const and: Prisma.UnitWhereInput[] = [];
    if (!query.includeDisabled) {
      const statusOr: Prisma.UnitWhereInput[] = [{ status: UNIT_STATUS.ENABLED }];
      if (query.selectedIds?.length) {
        statusOr.push({ id: { in: query.selectedIds.map((v) => BigInt(v)) } });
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
