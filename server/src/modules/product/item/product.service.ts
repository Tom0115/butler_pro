import { Injectable } from '@nestjs/common';
import {
  AUTO_CODE_RESERVED_MESSAGE,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  PRODUCT_STATUS,
  isReservedAutoCode,
} from '@butler/api-contracts';
import type {
  ProductCreateDto,
  ProductDeleteDto,
  ProductDto,
  ProductUpdateDto,
  ProductUpdatePriceDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { dec, moneyText, qtyText } from '../../../common/utils/money.js';
import { toProductData, purchasePriceInput, splitAliasColumn } from './product-shared.js';
import {
  PRODUCT_FK_GUARD,
  ProductInsertService,
  dupConflictError,
  lockProductBrand,
  lockProductCategory,
  lockProductUnit,
  productUniqueGuard,
} from './product-insert.service.js';
import { assertUnitUsable } from '../master-data/master-data-shared.js';
import { productAuditSnapshot, productDeleteSnapshot } from './product-shared.js';
import { deleteProductsCore } from './product-db.js';
import { recordPriceHistory, type PriceChange } from './product-insert.service.js';
import { withProductCode } from './product-shared.js';
import { toProductDto } from './product-shared.js';
import { loadProductDetailRow } from './product-db.js';
import { findReferencedProductIds } from './product-db.js';
import { classifyProductDeleteBlock } from './product-delete-eligibility.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { assertCasVersion, requireCasRow, type CasDomain } from '../../../common/crud/cas.js';

const PRODUCT_CAS: CasDomain = {
  domain: 'product',
  notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
  conflict: { code: ERR.PRODUCT.VERSION_CONFLICT, message: '该商品已被他人修改，请刷新后重试' },
};

const PRODUCT_DERIVED_COLUMNS = new Set<string>([
  'searchText',
  'dupKey',
  'nameNorm',
  'specNorm',
]);

function moneyEquals(a: unknown, b: unknown): boolean {
  const an = a == null ? null : String(a);
  const bn = b == null ? null : String(b);
  if (an === null || bn === null) return an === null && bn === null;
  return dec(an).equals(dec(bn));
}

function idEquals(
  a: number | bigint | null | undefined,
  b: number | bigint | null | undefined,
): boolean {
  if (a == null || b == null) return a == null && b == null;
  return BigInt(a) === BigInt(b);
}

@Injectable()
export class ProductService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
    private readonly inserter: ProductInsertService,
  ) {}

  async create(
    dto: ProductCreateDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductDto> {
    const assignCode = dto.code == null;

    return withWriteTx(
      this.prisma,
      {
        unique: {
          code: ERR.PRODUCT.NAME_DUPLICATED,
          message: '商品已存在（编码或名称冲突），请刷新后重试',
        },
        ...PRODUCT_FK_GUARD,
        context: 'productCreate',
      },
      async (tx) => {
        if (assignCode) await this.assertUnitExists(dto.unitId, false, tx);
        return withProductCode(tx, {
          auto: assignCode,
          manualCode: dto.code,
          write: (code) => this.insertProduct(tx, dto, code, assignCode, operator, ip),
        });
      },
    ).catch(async (e: unknown) => {
      if (e instanceof BizException && e.bizCode === ERR.PRODUCT.NAME_DUPLICATED) {
        const dupKey = (e.bizDetails as { dupKey?: string } | undefined)?.dupKey;
        if (dupKey != null) throw await dupConflictError(this.prisma, dupKey);
      }
      throw e;
    });
  }

  private async insertProduct(
    tx: Prisma.TransactionClient,
    dto: ProductCreateDto,
    code: string,
    codeGenerated: boolean,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductDto> {
    const row = await this.inserter.insert(
      tx,
      {
        code,
        name: dto.name,
        aliases: dto.aliases,
        spec: dto.spec,
        categoryId: dto.categoryId ?? null,
        brandId: dto.brandId ?? null,
        unitId: dto.unitId,
        salePrice: dto.salePrice,
        purchasePrice: dto.purchasePrice,
        minStock: dto.minStock ?? null,
        maxStock: dto.maxStock ?? null,
        status: PRODUCT_STATUS.ENABLED,
        remark: dto.remark,
        initialQty: dto.initialQty ?? null,
        creatorId: BigInt(operator.sub),
      },
      { codeGenerated },
      operator,
    );

    const detail = await loadProductDetailRow(tx, row.id);

    await this.opLog.log(
      {
        userId: BigInt(operator.sub),
        username: operator.username,
        module: LOG_MODULES.PRODUCT,
        action: LOG_ACTIONS.PRODUCT_CREATE,
        targetId: detail.id,
        targetDesc: `商品 ${detail.name}（${detail.code}）`,
        detail: {
          ...(dto.initialQty != null ? { initialQty: qtyText(dto.initialQty) } : {}),
          ...(codeGenerated ? { codeAutoAssigned: true } : {}),
          after: productAuditSnapshot(detail),
        },
        ip,
      },
      { tx },
    );
    return toProductDto(detail);
  }

  async update(
    dto: ProductUpdateDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductDto> {
    let dupKeyForConflict: string | undefined;
    return withWriteTx(
      this.prisma,
      {
        ...productUniqueGuard(dto.code ?? ''),
        ...PRODUCT_FK_GUARD,
        context: 'productUpdate',
      },
      async (tx) => {
        const before = await tx.product.findUnique({
          where: { id: BigInt(dto.id) },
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
            brand: { select: { name: true } },
          },
        });
        if (!before) {
          throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
        }
        assertCasVersion(before, PRODUCT_CAS, dto.version);

        if (dto.code !== undefined && dto.code !== before.code && isReservedAutoCode(dto.code)) {
          throw new BizException(ERR.VALIDATION.FAILED, AUTO_CODE_RESERVED_MESSAGE);
        }

        let brandIdFinal: number | null = null;
        if (before.brandId != null) brandIdFinal = Number(before.brandId);
        if (dto.brandId !== undefined) brandIdFinal = dto.brandId;

        const unitChanged = dto.unitId !== undefined && BigInt(dto.unitId) !== before.unitId;
        if (dto.unitId !== undefined) {
          await this.assertUnitExists(dto.unitId, !unitChanged, tx);
        }

        let aliasesFinal = splitAliasColumn(before.aliases);
        if (dto.aliases !== undefined) aliasesFinal = dto.aliases;

        let minStockFinal: string | null = null;
        if (before.minStock != null) minStockFinal = before.minStock.toString();
        if (dto.minStock !== undefined) minStockFinal = dto.minStock;

        let maxStockFinal: string | null = null;
        if (before.maxStock != null) maxStockFinal = before.maxStock.toString();
        if (dto.maxStock !== undefined) maxStockFinal = dto.maxStock;

        if (
          minStockFinal != null &&
          maxStockFinal != null &&
          dec(minStockFinal).gt(dec(maxStockFinal))
        ) {
          throw new BizException(ERR.VALIDATION.FAILED, '库存下限不能大于上限');
        }

        let specFinal = before.spec;
        if (dto.spec !== undefined) specFinal = dto.spec;

        let categoryIdFinal: number | null = null;
        if (before.categoryId != null) categoryIdFinal = Number(before.categoryId);
        if (dto.categoryId !== undefined) categoryIdFinal = dto.categoryId;

        let unitIdFinal = Number(before.unitId);
        if (dto.unitId !== undefined) unitIdFinal = dto.unitId;

        let salePriceFinal = before.salePrice.toString();
        if (dto.salePrice !== undefined) salePriceFinal = dto.salePrice;

        let statusFinal = before.status;
        if (dto.status !== undefined) statusFinal = dto.status;

        let remarkFinal = before.remark;
        if (dto.remark !== undefined) remarkFinal = dto.remark;

        const purchase = purchasePriceInput(dto.purchasePrice);

        const writeData = {
          ...toProductData({
            code: dto.code ?? before.code,
            name: dto.name ?? before.name,
            aliases: aliasesFinal,
            spec: specFinal,
            categoryId: categoryIdFinal,
            brandId: brandIdFinal,
            unitId: unitIdFinal,
            salePrice: salePriceFinal,
            minStock: minStockFinal,
            maxStock: maxStockFinal,
            status: statusFinal,
            remark: remarkFinal,
          }),
          ...purchase,
        };
        dupKeyForConflict = writeData.dupKey;

        const data: Record<string, unknown> = {};
        const changed: string[] = [];
        const w = writeData as Record<string, unknown>;
        const b = before as unknown as Record<string, unknown>;
        const keep = (key: string, same: boolean) => {
          if (!same) {
            data[key] = w[key];
            changed.push(key);
          }
        };
        keep('code', w.code === b.code);
        keep('name', w.name === b.name);
        keep('aliases', w.aliases === b.aliases);
        keep('spec', w.spec === b.spec);
        keep('status', w.status === b.status);
        keep('remark', w.remark === b.remark);
        keep('categoryId', idEquals(w.categoryId as number | null, before.categoryId));
        keep('brandId', idEquals(w.brandId as number | null, before.brandId));
        keep('unitId', idEquals(w.unitId as number, before.unitId));
        keep('salePrice', moneyEquals(w.salePrice, before.salePrice));
        keep('minStock', moneyEquals(w.minStock, before.minStock));
        keep('maxStock', moneyEquals(w.maxStock, before.maxStock));
        if ('purchasePrice' in w) {
          keep('purchasePrice', moneyEquals(w.purchasePrice, before.purchasePrice));
        }
        if (w.searchText !== before.searchText) {
          data.searchText = w.searchText;
          changed.push('searchText');
        }
        if (w.dupKey !== before.dupKey) {
          data.dupKey = w.dupKey;
          changed.push('dupKey');
        }
        if (w.nameNorm !== before.nameNorm) {
          data.nameNorm = w.nameNorm;
          changed.push('nameNorm');
        }
        if (w.specNorm !== before.specNorm) {
          data.specNorm = w.specNorm;
          changed.push('specNorm');
        }

        if (changed.length === 0) {
          const intact = await loadProductDetailRow(tx, BigInt(dto.id));
          return toProductDto(intact);
        }

        const categoryChanged =
          dto.categoryId !== undefined &&
          (dto.categoryId == null
            ? before.categoryId != null
            : before.categoryId == null || BigInt(dto.categoryId) !== before.categoryId);
        if (categoryChanged && dto.categoryId != null) {
          await lockProductCategory(tx, dto.categoryId);
        }

        const brandChanged =
          dto.brandId !== undefined &&
          (dto.brandId == null
            ? before.brandId != null
            : before.brandId == null || BigInt(dto.brandId) !== before.brandId);
        if (brandChanged && brandIdFinal != null) {
          await lockProductBrand(tx, brandIdFinal, false);
        }
        if (unitChanged) {
          await lockProductUnit(tx, dto.unitId as number);
        }

        if (unitChanged) {
          const lockedRow = await tx.$queryRaw<Array<{ id: bigint }>>`
            SELECT id FROM products WHERE id = ${BigInt(dto.id)} FOR UPDATE
          `;
          if (lockedRow.length === 0) {
            throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
          }
          const { qty } = await this.inventory.lockStockRow(tx, BigInt(dto.id), { ensure: false });
          const records = await tx.inventoryRecord.count({
            where: { productId: BigInt(dto.id) },
          });
          const refs =
            (await findReferencedProductIds(tx, [BigInt(dto.id)])).get(BigInt(dto.id)) ?? 0;
          const block = classifyProductDeleteBlock({
            hasStock: !dec(qty).isZero(),
            recordCount: records,
            refCount: refs,
          });
          if (block === 'referenced') {
            throw new BizException(
              ERR.PRODUCT.IN_USE,
              `商品已被 ${refs} 条单据明细引用（含草稿/未完成的销售、采购、退货单），单位不可修改；请先处理相关单据，或新建商品`,
              { qty, recordCount: records, refCount: refs },
            );
          }
          if (block === 'has_stock') {
            throw new BizException(
              ERR.PRODUCT.HAS_STOCK,
              `商品仍有库存（${qty}），单位不可修改；请先将库存调整清零，或新建商品`,
              { qty, recordCount: records, refCount: refs },
            );
          }
          if (block === 'has_records') {
            throw new BizException(
              ERR.PRODUCT.HAS_RECORDS,
              `商品无库存但有 ${records} 条出入库流水，单位不可修改；请新建商品`,
              { qty, recordCount: records, refCount: refs },
            );
          }
        }

        const rows = await tx.product.updateManyAndReturn({
          where: { id: BigInt(dto.id), version: dto.version },
          data: { ...data, version: { increment: 1 } },
        });

        const updated = await requireCasRow(
          rows[0] ?? null,
          () =>
            tx.product.findUnique({
              where: { id: BigInt(dto.id) },
              select: { version: true },
            }),
          PRODUCT_CAS,
          dto.version,
        );

        const priceChanges: PriceChange[] = [];

        if (dto.salePrice !== undefined && 'salePrice' in data) {
          priceChanges.push({
            target: 'sale',
            from: before.salePrice.toString(),
            to: dto.salePrice,
          });
        }
        if ('purchasePrice' in data) {
          let purchaseFromBefore: string | null = null;
          if (before.purchasePrice != null) purchaseFromBefore = before.purchasePrice.toString();
          priceChanges.push({
            target: 'purchase',
            from: purchaseFromBefore,
            to: dto.purchasePrice ?? null,
          });
        }
        if (priceChanges.length > 0) {
          await recordPriceHistory(tx, updated.id, operator.username, priceChanges);
        }

        const detailRow = await loadProductDetailRow(tx, updated.id);

        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_UPDATE,
            targetId: updated.id,
            targetDesc: `商品 ${updated.name}（${updated.code}）`,
            detail: {
              before: productAuditSnapshot(before),
              after: productAuditSnapshot(updated),
              changed: changed.filter((key) => !PRODUCT_DERIVED_COLUMNS.has(key)),
            },
            ip,
          },
          { tx },
        );
        return toProductDto(detailRow);
      },
    ).catch(async (e: unknown) => {
      if (
        e instanceof BizException &&
        e.bizCode === ERR.PRODUCT.NAME_DUPLICATED &&
        dupKeyForConflict != null
      ) {
        throw await dupConflictError(this.prisma, dupKeyForConflict);
      }
      throw e;
    });
  }

  async updatePrice(
    dto: ProductUpdatePriceDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductDto> {
    const id = BigInt(dto.id);

    return withWriteTx(
      this.prisma,
      {
        notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
        context: 'productUpdatePrice',
      },
      async (tx) => {
        const locked = await tx.$queryRaw<
          Array<{ sale_price: string; purchase_price: string | null }>
        >`
          SELECT sale_price::text AS sale_price, purchase_price::text AS purchase_price
          FROM products WHERE id = ${id} FOR NO KEY UPDATE
        `;
        const current = locked[0];
        if (!current) {
          throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
        }
        const saleFrom = moneyText(current.sale_price);
        let purchaseFrom: string | null = null;
        if (current.purchase_price != null) purchaseFrom = moneyText(current.purchase_price);
        const priceChangedMessage = '价格已被他人修改，请刷新后重试';

        if (
          dto.expectedSalePrice !== undefined &&
          !dec(dto.expectedSalePrice).equals(dec(saleFrom))
        ) {
          throw new BizException(ERR.PRODUCT.PRICE_CHANGED, priceChangedMessage, {
            salePrice: saleFrom,
            purchasePrice: purchaseFrom,
          });
        }
        if (dto.expectedPurchasePrice !== undefined) {
          let mismatch: boolean;
          if (dto.expectedPurchasePrice == null) {
            mismatch = purchaseFrom != null;
          } else {
            mismatch =
              purchaseFrom == null || !dec(dto.expectedPurchasePrice).equals(dec(purchaseFrom));
          }
          if (mismatch) {
            throw new BizException(ERR.PRODUCT.PRICE_CHANGED, priceChangedMessage, {
              salePrice: saleFrom,
              purchasePrice: purchaseFrom,
            });
          }
        }

        const data: { salePrice?: string; purchasePrice?: string | null } = {};
        if (dto.salePrice != null && !dec(dto.salePrice).equals(dec(saleFrom))) {
          data.salePrice = moneyText(dto.salePrice);
        }
        if (dto.purchasePrice !== undefined) {
          let nextPurchase: string | null = null;
          if (dto.purchasePrice != null) nextPurchase = moneyText(dto.purchasePrice);
          let purchaseChanged: boolean;
          if (nextPurchase == null) {
            purchaseChanged = purchaseFrom != null;
          } else {
            purchaseChanged = purchaseFrom == null || !dec(nextPurchase).equals(dec(purchaseFrom));
          }
          if (purchaseChanged) data.purchasePrice = nextPurchase;
        }
        if (data.salePrice === undefined && data.purchasePrice === undefined) {
          return toProductDto(await loadProductDetailRow(tx, id));
        }

        const updated = await tx.product.update({
          where: { id },
          data: { ...data, version: { increment: 1 } },
        });

        let saleTo = saleFrom;
        if (data.salePrice !== undefined) saleTo = data.salePrice;
        let purchaseTo = purchaseFrom;
        if (data.purchasePrice !== undefined) purchaseTo = data.purchasePrice;
        await recordPriceHistory(tx, updated.id, operator.username, [
          { target: 'sale', from: saleFrom, to: saleTo },
          { target: 'purchase', from: purchaseFrom, to: purchaseTo },
        ]);
        const row = await loadProductDetailRow(tx, updated.id);

        let afterPurchasePrice: string | null = null;
        if (row.purchasePrice != null) afterPurchasePrice = moneyText(row.purchasePrice.toString());

        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_UPDATE_PRICE,
            targetId: updated.id,
            targetDesc: `商品改价 ${row.name}（${row.code}）`,
            detail: {
              before: { salePrice: saleFrom, purchasePrice: purchaseFrom },
              after: {
                salePrice: moneyText(row.salePrice.toString()),
                purchasePrice: afterPurchasePrice,
              },
            },
            ip,
          },
          { tx },
        );
        return toProductDto(row);
      },
    );
  }

  async delete(
    dto: ProductDeleteDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<{ success: true }> {
    const productId = BigInt(dto.id);

    return withWriteTx(
      this.prisma,
      {
        notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },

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

        const refCount =
          (await findReferencedProductIds(tx, [productId])).get(productId) ?? 0;
        const inv = await tx.inventory.findUnique({
          where: { productId },
          select: { qty: true },
        });
        const hasStock = inv != null && !dec(inv.qty).isZero();
        const recordCount = await tx.inventoryRecord.count({ where: { productId } });
        const block = classifyProductDeleteBlock({ hasStock, recordCount, refCount });
        if (block === 'referenced') {
          throw new BizException(
            ERR.PRODUCT.IN_USE,
            `商品已被 ${refCount} 条单据明细引用（销售/进货/退货），不可删除；可停用`,
            { qty: inv ? String(inv.qty) : null, recordCount, refCount },
          );
        }
        if (block === 'has_stock') {
          throw new BizException(
            ERR.PRODUCT.HAS_STOCK,
            `商品仍有库存（${inv ? String(inv.qty) : '0'}），不可删除；请先将库存调整清零；清零后若仍有历史流水，请改用「停用」`,
            { qty: inv ? String(inv.qty) : null, recordCount, refCount },
          );
        }
        if (block === 'has_records') {
          throw new BizException(
            ERR.PRODUCT.HAS_RECORDS,
            `商品无库存但有 ${recordCount} 条出入库流水，不可删除；如需停售请改用「停用」`,
            { qty: inv ? String(inv.qty) : null, recordCount, refCount },
          );
        }

        const outcome = await deleteProductsCore(tx, this.inventory, [productId], {
          id: productId,
          version: dto.version,
        });
        const locked = outcome.rows[0];
        if (!locked) {

          throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
        }
        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_DELETE,
            targetId: productId,

            targetDesc: `商品 ${locked.name}（${locked.code}）`,
            detail: { before: productDeleteSnapshot(locked) },
            ip,
          },
          { tx },
        );
        return { success: true as const };
      },
    );
  }

  private async assertUnitExists(
    unitId: number,
    retained = false,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<void> {
    const unit = await db.unit.findUnique({
      where: { id: BigInt(unitId) },
      select: { name: true, status: true },
    });
    assertUnitUsable(unit, { retained });
  }

}
