import { Injectable } from '@nestjs/common';
import { LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { ProductCreateDto, ProductDto } from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { exactQuantity } from '@butler/money-kernel';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { ProductInsertService, buildInsertInput } from './product-insert.service.js';
import { PRODUCT_FK_GUARD } from './product-reference.js';
import { loadProductDetailRow } from './product-db.js';
import { productAuditSnapshot, toProductDto } from './product-shared.js';
import {
  isAutoCodeConflict,
  nextAutoCode,
  resyncAutoCodeCounter,
  type ProductCodeOrigin,
} from './product-code.js';

@Injectable()
export class ProductCreateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,
    private readonly inserter: ProductInsertService,
  ) {}

  async create(dto: ProductCreateDto, operator: AuthUser): Promise<ProductDto> {
    if (dto.code != null) return this.createWithCode(dto, dto.code, 'manual', operator);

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
    return withWriteTx(
      this.prisma,
      {
        ...PRODUCT_FK_GUARD,
        context: 'productCreate',
      },
      async (tx) => {
        const created = await this.inserter.insert(
          tx,
          buildInsertInput({ ...dto, creatorId: operator.id }, code),
          { origin },
          operator,
        );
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
              ...(dto.initialQty != null ? { initialQty: exactQuantity(dto.initialQty) } : {}),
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
