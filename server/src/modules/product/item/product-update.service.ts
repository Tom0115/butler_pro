import { LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import type { ProductDto, ProductUpdateDto } from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { casExpect, casWrite } from '../../../common/crud/cas.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import { resolveProductCode } from './product-code-plan.js';
import { lockBrandRow, lockCategoryRow, lockUnitRow } from '../dictionaries/reference-lock.js';
import {
  PRODUCT_CAS,
  PRODUCT_FK_GUARD,
  PRODUCT_NOT_FOUND,
  productUniqueGuard,
} from './product-guard.js';
import {
  assertProductNotInUse,
  loadProductUsageFacts,
} from './product-in-use.js';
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
  id: bigint,
  unitChange?: ProductUnitChange,
): Promise<void> {
  if (!unitChange) return;
  const facts = (await loadProductUsageFacts(tx, [id])).get(id);
  if (!facts) {
    throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
  }
  assertProductNotInUse(facts, 'unit');
}

@Injectable()
export class ProductUpdateService {
  constructor(
    private readonly prisma: PrismaService,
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
        casExpect(before, PRODUCT_CAS, dto.version);
        const codePlan = resolveProductCode({
          raw: dto.code,
          action: 'update',
          beforeCode: before.code,
        });
        const plan: UpdatePlan = {
          id,
          version: dto.version,
          ...buildProductUpdatePatch(before, {
            ...dto,
            code: codePlan.kind === 'manual' ? codePlan.code : undefined,
          }),
        };
        if (plan.changed.length === 0) {
          return toProductDto(await loadProductDetailRow(tx, id));
        }
        const unitNames = await lockUpdateReferences(tx, plan);
        await assertUnitChangeAllowed(tx, id, plan.unitChange);
        const updated = await casWrite({
          domain: PRODUCT_CAS,
          expectedVersion: plan.version,
          execute: () =>
            tx.product.updateManyAndReturn({
              where: { id: plan.id, version: plan.version },
              data: { ...plan.data, version: { increment: 1 } },
            }),
          reloadVersion: () =>
            tx.product.findUnique({
              where: { id: plan.id },
              select: { version: true },
            }),
        });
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
