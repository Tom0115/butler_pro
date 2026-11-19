import { Injectable } from '@nestjs/common';
import { LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { ProductCreateDto, ProductDto } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { quantityWire } from '../../../common/money/index.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { ProductInsertService, buildInsertInput } from './product-insert.service.js';
import { PRODUCT_FK_GUARD } from './product-reference.js';
import { assertUnitExists } from './product-reference.js';
import { loadProductDetailRow } from './product-db.js';
import { productAuditSnapshot, toProductDto } from './product-shared.js';
import { isAutoCodeConflict, nextAutoCode, resyncAutoCodeCounter } from './product-code.js';

@Injectable()
export class ProductCreateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly inserter: ProductInsertService,
  ) {}

  async create(dto: ProductCreateDto, operator: JwtUserPayload): Promise<ProductDto> {
    const assignCode = dto.code == null;
    if (assignCode) await assertUnitExists(this.prisma, dto.unitId, false);

    if (!assignCode) return this.createWithCode(dto, dto.code as string, false, operator);

    const firstCode = await nextAutoCode(this.prisma);
    try {
      return await this.createWithCode(dto, firstCode, true, operator);
    } catch (e) {
      if (!isAutoCodeConflict(e)) throw e;
      await resyncAutoCodeCounter(this.prisma);
      return this.createWithCode(dto, await nextAutoCode(this.prisma), true, operator);
    }
  }

  private async createWithCode(
    dto: ProductCreateDto,
    code: string,
    codeGenerated: boolean,
    operator: JwtUserPayload,
  ): Promise<ProductDto> {
    return withWriteTx(
      this.prisma,
      {
        ...PRODUCT_FK_GUARD,
        context: 'productCreate',
      },
      async (tx) => {
        const userId = BigInt(operator.sub);
        const row = await this.inserter.insert(
          tx,
          buildInsertInput({ ...dto, creatorId: userId }, code),
          { codeGenerated },
          operator,
        );
        return this.loadAndAuditCreated(tx, row, dto, codeGenerated, operator, userId);
      },
    );
  }

  private async loadAndAuditCreated(
    tx: Prisma.TransactionClient,
    row: { id: bigint },
    dto: ProductCreateDto,
    codeGenerated: boolean,
    operator: JwtUserPayload,
    userId: bigint,
  ): Promise<ProductDto> {
    const detail = await loadProductDetailRow(tx, row.id);
    await this.opLog.log(
      {
        userId,
        username: operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.PRODUCT_CREATE,
        targetId: detail.id,
        targetDesc: `商品 ${detail.name}（${detail.code}）`,
        detail: {
          ...(dto.initialQty != null ? { initialQty: quantityWire(dto.initialQty) } : {}),
          ...(codeGenerated ? { codeAutoAssigned: true } : {}),
          after: productAuditSnapshot(detail),
        },
      },
      { tx },
    );
    return toProductDto(detail);
  }
}
