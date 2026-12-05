import { LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { ProductCreateDto, ProductDto } from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import {
  isAutoCodeConflict,
  nextAutoCode,
  resyncAutoCodeCounter,
  type ProductCodeOrigin,
} from './product-code-dispenser.js';
import { loadProductDetailRow, productAuditSnapshot, toProductDto } from './product-row.js';
import { resolveProductCode } from './product-code-plan.js';
import { ProductInsertService, toCreationInput } from './product-insert.service.js';

@Injectable()
export class ProductCreateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly inserter: ProductInsertService,
  ) {}

  async create(dto: ProductCreateDto, operator: AuthUser): Promise<ProductDto> {
    const plan = resolveProductCode({ raw: dto.code, action: 'create' });
    if (plan.kind === 'manual') {
      return this.createWithCode(dto, plan.code, 'manual', operator);
    }

    const firstCode = await nextAutoCode(this.prisma);
    try {
      return await this.createWithCode(dto, firstCode, 'auto', operator);
    } catch (e) {
      if (!isAutoCodeConflict(e)) throw e;
      await resyncAutoCodeCounter(this.prisma);
      return this.createWithCode(dto, await nextAutoCode(this.prisma), 'auto', operator);
    }
  }

  private async createWithCode(
    dto: ProductCreateDto,
    code: string,
    origin: ProductCodeOrigin,
    operator: AuthUser,
  ): Promise<ProductDto> {
    const input = toCreationInput(dto, { code, codeOrigin: origin, creatorId: operator.id });
    return withWriteTx(
      this.prisma,
      { context: 'productCreate' },
      async (tx) => {
        const created = await this.inserter.applyCreation(tx, input, operator);
        const detail = await loadProductDetailRow(tx, created.id);
        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_CREATE,
            targetId: detail.id,
            targetDesc: `商品 ${detail.name}（${detail.code}）`,
            detail: {
              ...(created.openingQty != null ? { initialQty: created.openingQty } : {}),
              ...(origin === 'auto' ? { codeAutoAssigned: true } : {}),
              snapshot: productAuditSnapshot(detail),
            },
          },
          { tx },
        );
        return toProductDto(detail);
      },
    );
  }
}
