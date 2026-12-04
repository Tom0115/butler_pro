import {
  AUTO_CODE_RESERVED_MESSAGE,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  isReservedAutoCode,
} from '@butler/api-contracts';
import type { ProductDto, ProductUpdateDto } from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion, requireCasRow } from '../../../common/crud/cas.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import { lockBrandRow, lockCategoryRow, lockUnitRow } from '../dictionaries/reference-lock.js';
import {
  PRODUCT_CAS,
  PRODUCT_FK_GUARD,
  PRODUCT_NOT_FOUND,
  productUniqueGuard,
} from './product-guard.js';
import { assertProductNotInUse } from './product-in-use.js';
import {
  loadProductDetailRow,
  productAuditSnapshot,
  toProductDto,
  type ProductAuditRow,
} from './product-row.js';
import { recordPriceHistory } from './product-write.js';
import {
  buildProductUpdatePatch,
  PRODUCT_DERIVED_COLUMNS,
  type ProductUpdateBefore,
  type ProductUpdatePatch,
  type ProductUnitChange,
} from './product-diff.js';

type UpdatePlan = ProductUpdatePatch & { id: bigint; version: number };

type ProductCasRow = ProductAuditRow & { id: bigint; version: number };

type UnitNames = { from: string | null; to: string | null };

type UpdateBeforeRow = ProductUpdateBefore & { version: number };

async function loadUpdateBefore(
  tx: Prisma.TransactionClient,
  id: bigint,
): Promise<UpdateBeforeRow> {
  const before = await tx.product.findUnique({
    where: { id },
    select: {
      code: true,
      name: true,
      salePrice: true,
      purchasePrice: true,
      status: true,
      unitId: true,
      brandId: true,
      spec: true,
      aliases: true,
      categoryId: true,
      minStock: true,
      maxStock: true,
      remark: true,
      searchText: true,
      dupKey: true,
      nameNorm: true,
      specNorm: true,
      version: true,
    },
  });
  if (!before) {
    throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
  }
  return before;
}

function assertManualCodeNotReserved(dto: ProductUpdateDto, before: ProductUpdateBefore): void {
  if (dto.code !== undefined && dto.code !== before.code && isReservedAutoCode(dto.code)) {
    throw new BizException(ERR.VALIDATION.FAILED, AUTO_CODE_RESERVED_MESSAGE);
  }
}

async function lockUpdateReferences(
  tx: Prisma.TransactionClient,
  plan: UpdatePlan,
): Promise<UnitNames | undefined> {
  if (plan.data.categoryId != null) {
    await lockCategoryRow(tx, plan.data.categoryId);
  }
  if (plan.data.brandId != null) {
    await lockBrandRow(tx, plan.data.brandId);
  }
  if (!plan.unitChange) {
    return undefined;
  }
  return {
    from: await lockUnitRow(tx, plan.unitChange.fromId, true),
    to: await lockUnitRow(tx, plan.unitChange.toId),
  };
}

async function assertUnitChangeAllowed(
  tx: Prisma.TransactionClient,
  inventory: InventoryService,
  id: bigint,
  unitChange?: ProductUnitChange,
): Promise<void> {
  if (!unitChange) return;
  const lockedRow = await tx.$queryRaw<Array<{ id: bigint }>>`
    SELECT id FROM products WHERE id = ${id} FOR UPDATE
  `;
  if (lockedRow.length === 0) {
    throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
  }
  const qty = await inventory.findLockedStockQty(tx, id);
  await assertProductNotInUse(tx, id, qty, 'unit');
}

@Injectable()
export class ProductUpdateService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async update(dto: ProductUpdateDto, operator: AuthUser): Promise<ProductDto> {
    return withWriteTx(
      this.prisma,
      {
        ...productUniqueGuard(dto.code),
        ...PRODUCT_FK_GUARD,
        context: 'productUpdate',
      },
      async (tx) => {
        const id = toDbId(dto.id);
        const before = await loadUpdateBefore(tx, id);
        assertCasVersion(before, PRODUCT_CAS, dto.version);
        assertManualCodeNotReserved(dto, before);
        const plan: UpdatePlan = { id, version: dto.version, ...buildProductUpdatePatch(before, dto) };
        if (plan.changed.length === 0) {
          return toProductDto(await loadProductDetailRow(tx, id));
        }
        const unitNames = await lockUpdateReferences(tx, plan);
        await assertUnitChangeAllowed(tx, this.inventory, id, plan.unitChange);
        const rows = await tx.product.updateManyAndReturn({
          where: { id: plan.id, version: plan.version },
          data: { ...plan.data, version: { increment: 1 } },
        });
        const updated = await requireCasRow(
          rows[0] ?? null,
          () =>
            tx.product.findUnique({
              where: { id: plan.id },
              select: { version: true },
            }),
          PRODUCT_CAS,
          plan.version,
        );
        await recordPriceHistory(tx, updated.id, operator.username, plan.priceChanges);
        return this.finishUpdate(tx, { before, updated, plan, unitNames, operator });
      },
    );
  }

  private async finishUpdate(
    tx: Prisma.TransactionClient,
    deps: {
      before: UpdateBeforeRow;
      updated: ProductCasRow;
      plan: UpdatePlan;
      unitNames?: UnitNames;
      operator: AuthUser;
    },
  ): Promise<ProductDto> {
    const detailRow = await loadProductDetailRow(tx, deps.plan.id);
    const businessChanged = deps.plan.changed.filter((key) => !PRODUCT_DERIVED_COLUMNS.has(key));
    const derivedOnly = businessChanged.length === 0 && deps.plan.changed.length > 0;
    await this.opLog.log(
      {
        userId: deps.operator.id,
        username: deps.operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.PRODUCT_UPDATE,
        targetId: deps.updated.id,
        targetDesc: `商品 ${deps.updated.name}（${deps.updated.code}）`,
        detail: {
          before: productAuditSnapshot(deps.before),
          after: productAuditSnapshot(deps.updated),
          changed: businessChanged,
          ...(deps.plan.unitChange && deps.unitNames
            ? {
                unitChange: {
                  from: deps.unitNames.from,
                  to: deps.unitNames.to,
                  pricesRetained: true,
                },
              }
            : {}),
          ...(derivedOnly ? { derivedRebuild: true } : {}),
        },
      },
      { tx },
    );
    return toProductDto(detailRow);
  }
}
