import {
  AUTO_CODE_PREFIX,
  AUTO_CODE_WATERMARK_PATTERN,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  PRICE_TARGET,
  PRODUCT_STATUS,
  codeIssue,
  isReservedAutoCode,
} from '@butler/api-contracts';
import type {
  ProductCreateDto,
  ProductDeleteDto,
  ProductDto,
  ProductStatus,
} from '@butler/api-contracts';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { dec, exactQuantity } from '@butler/money-kernel';
import { PrismaService } from '../../prisma/prisma.service.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { AuthUser } from '../../auth/auth.decorators.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { guardDb } from '../../../common/prisma/guard-db.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion, throwVersionConflict } from '../../../common/crud/cas.js';
import { logger } from '../../../common/logger/logger.js';
import { toDbId } from '../../../common/utils/wire-id.js';
import { lockBrandRow, lockCategoryRow, lockUnitRow } from '../dictionaries/reference-lock.js';
import {
  PRODUCT_CAS,
  PRODUCT_FK_GUARD,
  PRODUCT_NOT_FOUND,
  PRODUCT_VERSION_CONFLICT,
  assertProductNotInUse,
  loadProductDetailRow,
  productAuditSnapshot,
  productUniqueGuard,
  purchasePriceInput,
  recordPriceHistory,
  toProductData,
  toProductDto,
  type ProductEditableInput,
} from './product-data.js';

const COUNTER_SCOPE = 'product';
const AUTO_CODE_SEQ_START = 1000;

type CodeDb = Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>;
type CodeQueryDb = Pick<CodeDb, '$queryRaw'>;

export type ProductCodeOrigin = 'auto' | 'manual';

export function assertCodeShape(code: string, opts: { origin?: ProductCodeOrigin } = {}): void {
  const issue = codeIssue(code);
  if (issue) throw new BizException(ERR.PRODUCT.CODE_INVALID, `编码"${code}"${issue}`);
  if (opts.origin !== 'auto' && isReservedAutoCode(code)) {
    throw new BizException(
      ERR.PRODUCT.CODE_INVALID,
      `编码"${code}"是系统自动编码保留段（P+数字），请换一个`,
    );
  }
}

export async function nextAutoCode(db: CodeQueryDb): Promise<string> {
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`
    INSERT INTO "product_code_counters" ("scope", "seq") VALUES (${COUNTER_SCOPE}, ${AUTO_CODE_SEQ_START + 1})
    ON CONFLICT ("scope") DO UPDATE SET "seq" = "product_code_counters"."seq" + 1
    RETURNING "seq"
  `;
  const seq = rows[0]?.seq;
  if (seq == null) {

    throw new Error(`商品编码计数器未返回序号（scope=${COUNTER_SCOPE}）`);
  }
  return `${AUTO_CODE_PREFIX}${String(seq)}`;
}

export async function resyncAutoCodeCounter(db: CodeDb): Promise<void> {
  await db.$executeRaw`
    INSERT INTO "product_code_counters" ("scope", "seq")
    SELECT ${COUNTER_SCOPE}, COALESCE(MAX(substring("code" from 2)::bigint), ${AUTO_CODE_SEQ_START})
      FROM "products"
     WHERE "code" ~* ${AUTO_CODE_WATERMARK_PATTERN}
    ON CONFLICT ("scope") DO UPDATE
       SET "seq" = GREATEST("product_code_counters"."seq", EXCLUDED."seq")
  `;
}

export async function reserveAutoCodes(db: CodeDb, count: number): Promise<string[]> {
  if (count <= 0) return [];
  await resyncAutoCodeCounter(db);
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`
    INSERT INTO "product_code_counters" ("scope", "seq")
    VALUES (${COUNTER_SCOPE}, ${AUTO_CODE_SEQ_START + count})
    ON CONFLICT ("scope") DO UPDATE
       SET "seq" = "product_code_counters"."seq" + ${count}
    RETURNING "seq"
  `;
  const end = rows[0]?.seq;
  if (end == null) {
    throw new Error(`商品编码计数器未返回序号（scope=${COUNTER_SCOPE}）`);
  }
  const endSeq = BigInt(end);
  const codes: string[] = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    codes.push(`${AUTO_CODE_PREFIX}${String(endSeq - BigInt(offset))}`);
  }
  return codes;
}

export function isAutoCodeConflict(e: unknown): boolean {
  if (!(e instanceof BizException) || e.bizCode !== ERR.PRODUCT.CODE_EXISTS) return false;
  const field = (e.bizDetails as { uniqueField?: string } | undefined)?.uniqueField;
  if (field === 'code') return true;
  if (field == null) {
    logger.warn('自动编码：唯一冲突未带 uniqueField（约束名未识别），按非编码冲突处理、不重试');
  }
  return false;
}

export interface InsertProductSource {
  name: string;
  aliases?: string[];
  spec?: string | null;
  categoryId?: string | bigint | null;
  brandId?: string | bigint | null;
  unitId: string | bigint;
  salePrice: string;
  purchasePrice?: string | null;
  minStock?: string | null;
  maxStock?: string | null;
  status?: ProductStatus;
  remark?: string | null;
  initialQty?: string | null;
  creatorId: bigint;
}

interface InsertProductOptions {
  code: string;
  origin: ProductCodeOrigin;
}

interface InsertProductResult {
  id: bigint;
  code: string;
}

@Injectable()
export class ProductInsertService {
  constructor(private readonly inventory: InventoryService) {}

  async insert(
    tx: Prisma.TransactionClient,
    source: InsertProductSource,
    opts: InsertProductOptions,
    operator: AuthUser,
  ): Promise<InsertProductResult> {
    const editable: ProductEditableInput = {
      ...source,
      code: opts.code,
      aliases: source.aliases ?? [],
      spec: source.spec ?? null,
      categoryId: source.categoryId ?? null,
      brandId: source.brandId ?? null,
      minStock: source.minStock ?? null,
      maxStock: source.maxStock ?? null,
      status: source.status ?? PRODUCT_STATUS.ENABLED,
      remark: source.remark ?? null,
    };

    assertCodeShape(editable.code, { origin: opts.origin });

    const initialQty = source.initialQty == null ? null : dec(source.initialQty);
    if (initialQty?.isNegative()) {
      throw new BizException(ERR.VALIDATION.FAILED, '期初库存不能为负');
    }

    if (editable.categoryId != null) await lockCategoryRow(tx, editable.categoryId);
    if (editable.brandId != null) await lockBrandRow(tx, editable.brandId);
    await lockUnitRow(tx, editable.unitId);

    const data = {
      ...toProductData(editable),
      ...purchasePriceInput(source.purchasePrice),
      creatorId: source.creatorId,
    };

    const created = await guardDb(
      () =>
        tx.product.create({
          data,
          select: { id: true, code: true },
        }),
      { ...productUniqueGuard(editable.code), ...PRODUCT_FK_GUARD },
    );

    if (initialQty?.gt(0)) {
      await this.inventory.applyOpeningStock(tx, {
        productId: created.id,
        qty: initialQty.toString(),
        operatorId: operator.id,
      });
    }

    await recordPriceHistory(tx, created.id, operator.username, [
      { target: PRICE_TARGET.SALE, from: null, to: editable.salePrice },
      { target: PRICE_TARGET.PURCHASE, from: null, to: data.purchasePrice ?? null },
    ]);

    return created;
  }
}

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
          { ...dto, creatorId: operator.id },
          { code, origin },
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

interface LockedProductRow {
  id: bigint;
  version: number;
  code: string;
  name: string;
  spec: string | null;
  aliases: string | null;
  categoryId: bigint | null;
  brandId: bigint | null;
  unitId: bigint;
  minStock: string | null;
  maxStock: string | null;
  salePrice: string;
  purchasePrice: string | null;
  status: string;
  remark: string | null;
}

@Injectable()
export class ProductDeleteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}

  async delete(dto: ProductDeleteDto, operator: AuthUser): Promise<{ success: true }> {
    const productId = toDbId(dto.id);

    return withWriteTx(
      this.prisma,
      {
        notFound: PRODUCT_NOT_FOUND,
        fk: {
          code: ERR.PRODUCT.IN_USE,
          message:
            '删除瞬间有新的库存或单据挂上了该商品，本次未删除，请刷新后重试；长期不用可改为停用',
        },
        context: 'productDelete',
      },
      async (tx) => {
        const before = await tx.product.findUnique({
          where: { id: productId },
          select: { id: true, version: true },
        });
        assertCasVersion(before, PRODUCT_CAS, dto.version);

        const lockedRows = await tx.$queryRaw<LockedProductRow[]>`
          SELECT id, version, code, name, spec, aliases,
                 category_id AS "categoryId",
                 brand_id AS "brandId",
                 unit_id AS "unitId",
                 min_stock::text AS "minStock",
                 max_stock::text AS "maxStock",
                 sale_price::text AS "salePrice",
                 purchase_price::text AS "purchasePrice",
                 status::text AS "status",
                 remark
          FROM products
          WHERE id = ${productId}
          FOR UPDATE
        `;
        const locked = lockedRows[0];
        if (!locked) {
          throw new BizException(PRODUCT_NOT_FOUND.code, PRODUCT_NOT_FOUND.message);
        }
        if (locked.version !== dto.version) {
          throwVersionConflict({
            domain: 'product',
            ...PRODUCT_VERSION_CONFLICT,
            currentVersion: locked.version,
            expectedVersion: dto.version,
          });
        }

        const stockQty = await this.inventory.lockExistingStockRows(tx, [productId]);
        await assertProductNotInUse(
          tx,
          productId,
          stockQty.get(String(productId)) ?? null,
          'delete',
        );

        await this.inventory.purgeZeroStockRows(tx, [productId]);
        await tx.product.deleteMany({ where: { id: productId } });

        await this.opLog.log(
          {
            userId: operator.id,
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_DELETE,
            targetId: productId,
            targetDesc: `商品 ${locked.name}（${locked.code}）`,
            detail: { snapshot: productAuditSnapshot(locked) },
          },
          { tx },
        );
        return { success: true as const };
      },
    );
  }
}
