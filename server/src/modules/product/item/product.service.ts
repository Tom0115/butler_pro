import { Injectable } from '@nestjs/common';
import {
  AUTO_CODE_RESERVED_MESSAGE,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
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
import { InventoryService } from '../../inventory/stock/inventory.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { dec, moneyText, qtyText } from '../../../common/utils/money.js';
import { toProductData, purchasePriceInput, splitAliasColumn } from './product-data.js';
import {
  PRODUCT_FK_GUARD,
  ProductInsertService,
  dupConflictError,
  lockProductBrand,
  lockProductUnit,
  productUniqueGuard,
} from './product-insert.service.js';
import { assertUnitUsable } from '../master-data/unit-reference.js';
import { productAuditSnapshot, productDeleteSnapshot } from './product-audit.js';
import { deleteProductsCore } from './product-delete-core.js';
import { recordPriceHistory, type PriceChange } from './product-price-history.js';
import { withProductCode } from './product-code.js';
import { toProductDto } from './product-dto.js';
import { loadProductDetailRow } from './product-detail-row.js';
import { findReferencedProductIds } from './product-reference.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { withWriteTx } from '../../../common/crud/write-tx.js';
import { finishWrite } from '../../../common/crud/complete.js';
import { requireCasRow, throwVersionConflict } from '../../../common/crud/cas.js';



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




    if (assignCode) await this.assertUnitExists(dto.unitId);



    return withProductCode(this.prisma, {
      auto: assignCode,
      manualCode: dto.code,
      write: (code) => this.writeProduct(dto, code, assignCode, operator, ip),
    });
  }


  private async writeProduct(
    dto: ProductCreateDto,
    code: string,
    codeGenerated: boolean,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductDto> {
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
            status: dto.status,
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
        return finishWrite(tx, toProductDto(detail));
      },
    ).catch(async (e: unknown) => {

        if (e instanceof BizException && e.bizCode === ERR.PRODUCT.NAME_DUPLICATED) {
          const dupKey = (e.bizDetails as { dupKey?: string } | undefined)?.dupKey;
          if (dupKey != null) throw await dupConflictError(this.prisma, dupKey);
        }
        throw e;
      });
  }




  async update(
    dto: ProductUpdateDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductDto> {
    const before = await this.prisma.product.findUnique({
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

        version: true,
        brand: { select: { name: true } },
      },
    });
    if (!before) {
      throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
    }

    if (dto.code !== undefined && dto.code !== before.code && isReservedAutoCode(dto.code)) {
      throw new BizException(ERR.VALIDATION.FAILED, AUTO_CODE_RESERVED_MESSAGE);
    }

    const brandIdFinal =
      dto.brandId !== undefined
        ? dto.brandId
        : before.brandId != null
          ? Number(before.brandId)
          : null;

    const unitChanged = dto.unitId !== undefined && BigInt(dto.unitId) !== before.unitId;
    if (dto.unitId !== undefined) {
      await this.assertUnitExists(dto.unitId, !unitChanged);
    }





    const aliasesFinal =
      dto.aliases !== undefined ? dto.aliases : splitAliasColumn(before.aliases);
    const minStockFinal =
      dto.minStock !== undefined
        ? dto.minStock
        : before.minStock != null
          ? before.minStock.toString()
          : null;
    const maxStockFinal =
      dto.maxStock !== undefined
        ? dto.maxStock
        : before.maxStock != null
          ? before.maxStock.toString()
          : null;
    if (
      minStockFinal != null &&
      maxStockFinal != null &&
      dec(minStockFinal).gt(dec(maxStockFinal))
    ) {

      throw new BizException(ERR.VALIDATION.FAILED, '库存下限不能大于上限');
    }


    const specFinal = dto.spec !== undefined ? dto.spec : before.spec;


    const purchase = purchasePriceInput(dto.purchasePrice);


    const writeData = {
      ...toProductData({
        code: dto.code ?? before.code,
        name: dto.name ?? before.name,
        aliases: aliasesFinal,
        spec: specFinal,
        categoryId:
          dto.categoryId !== undefined
            ? dto.categoryId
            : before.categoryId != null
              ? Number(before.categoryId)
              : null,
        brandId: brandIdFinal,
        unitId: dto.unitId !== undefined ? dto.unitId : Number(before.unitId),
        salePrice: dto.salePrice !== undefined ? dto.salePrice : before.salePrice.toString(),
        minStock: minStockFinal,
        maxStock: maxStockFinal,
        status: dto.status !== undefined ? dto.status : before.status,
        remark: dto.remark !== undefined ? dto.remark : before.remark,
      }),
      ...purchase,
    };




    const norm = (v: unknown): string => {
      if (v === null || v === undefined) return '\u0000null';
      if (Array.isArray(v)) return JSON.stringify(v);
      if (v instanceof Date) return v.toISOString();



      if (typeof v === 'object') {
        const decLike = v as { toFixed?: (n: number) => string };
        return typeof decLike.toFixed === 'function' ? decLike.toFixed(2) : String(v);
      }
      return String(v);
    };
    const data: Record<string, unknown> = {};
    const changed: string[] = [];
    for (const [key, value] of Object.entries(writeData)) {
      if (norm(value) !== norm((before as Record<string, unknown>)[key])) {
        data[key] = value;
        changed.push(key);
      }
    }

    const row = await withWriteTx(
      this.prisma,
      {
        ...productUniqueGuard(dto.code ?? before.code),
        ...PRODUCT_FK_GUARD,
        context: 'productUpdate',
      },
      async (tx) => {

        if (changed.length === 0) {
          const intact = await loadProductDetailRow(tx, BigInt(dto.id));
          return finishWrite(tx, toProductDto(intact));
        }

        if (brandIdFinal != null) {
          await lockProductBrand(tx, brandIdFinal, BigInt(brandIdFinal) === before.brandId);
        }


        if (unitChanged) {
          await lockProductUnit(tx, dto.unitId as number);
        }

        if (unitChanged && dto.version === before.version) {
          const { qty } = await this.inventory.lockStockRow(tx, BigInt(dto.id));
          const records = await tx.inventoryRecord.count({
            where: { productId: BigInt(dto.id) },
          });
          if (!dec(qty).isZero() || records > 0) {
            throw new BizException(
              ERR.PRODUCT.HAS_STOCK,
              '商品已有库存或出入库流水，单位不可修改；请先清零库存走调整，或新建商品',
            );
          }
        }

        const rows = await tx.product.updateManyAndReturn({
          where: { id: BigInt(dto.id), version: dto.version },
          data: { ...data, version: { increment: 1 } },
        });

        const updated = await requireCasRow(
          rows,
          () =>
            tx.product.findUnique({
              where: { id: BigInt(dto.id) },
              select: { version: true },
            }),
          {
            domain: 'product',
            notFound: { code: ERR.PRODUCT.NOT_FOUND, message: '商品不存在或已被删除' },
            conflict: {
              code: ERR.PRODUCT.VERSION_CONFLICT,
              message: '该商品已被他人修改，请刷新后重试',
            },
            expectedVersion: dto.version,
          },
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
          priceChanges.push({
            target: 'purchase',
            from: before.purchasePrice != null ? before.purchasePrice.toString() : null,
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
              changed,
            },
            ip,
          },
          { tx },
        );
        return finishWrite(tx, toProductDto(detailRow));
      },
    ).catch(async (e: unknown) => {

      if (e instanceof BizException && e.bizCode === ERR.PRODUCT.NAME_DUPLICATED) {
        throw await dupConflictError(this.prisma, writeData.dupKey);
      }
      throw e;
    });
    return row;
  }




  async updatePrice(
    dto: ProductUpdatePriceDto,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ProductDto> {
    const id = BigInt(dto.id);

    const priceChangedMessage = '价格已被他人修改，请刷新后重试';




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
            FROM products WHERE id = ${id} FOR UPDATE
          `;
          const current = locked[0];
          if (!current) {
            throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
          }
          const saleFrom = moneyText(current.sale_price);
          const purchaseFrom =
            current.purchase_price != null ? moneyText(current.purchase_price) : null;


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
            const expectedPurchase =
              dto.expectedPurchasePrice != null ? moneyText(dto.expectedPurchasePrice) : null;
            const expectedMismatch =
              expectedPurchase == null
                ? purchaseFrom != null
                : purchaseFrom == null || !dec(expectedPurchase).equals(dec(purchaseFrom));
            if (expectedMismatch) {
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
            const nextPurchase =
              dto.purchasePrice != null ? moneyText(dto.purchasePrice) : null;
            const purchaseChanged =
              nextPurchase == null
                ? purchaseFrom != null
                : purchaseFrom == null || !dec(nextPurchase).equals(dec(purchaseFrom));
            if (purchaseChanged) data.purchasePrice = nextPurchase;
          }
        if (data.salePrice === undefined && data.purchasePrice === undefined) {

          return finishWrite(tx, toProductDto(await loadProductDetailRow(tx, id)));
        }

        const updated = await tx.product.update({
          where: { id },
          data: { ...data, version: { increment: 1 } },
        });


        await recordPriceHistory(tx, updated.id, operator.username, [
          {
            target: 'sale',
            from: saleFrom,
            to: data.salePrice !== undefined ? data.salePrice : saleFrom,
          },
          {
            target: 'purchase',
            from: purchaseFrom,
            to: data.purchasePrice !== undefined ? data.purchasePrice : purchaseFrom,
          },
        ]);
        const row = await loadProductDetailRow(tx, updated.id);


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
                purchasePrice:
                  row.purchasePrice != null ? moneyText(row.purchasePrice.toString()) : null,
              },
            },
            ip,
          },
          { tx },
        );
        return finishWrite(tx, toProductDto(row));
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
        if (!before) {
          throw new BizException(ERR.PRODUCT.NOT_FOUND, '商品不存在或已被删除');
        }
        if (before.version !== dto.version) {
          throwVersionConflict({
            domain: 'product',
            code: ERR.PRODUCT.VERSION_CONFLICT,
            message: '该商品已被他人修改，请刷新后重试',
            currentVersion: before.version,
            expectedVersion: dto.version,
          });
        }

        const recordCount = await tx.inventoryRecord.count({ where: { productId } });
        if (recordCount > 0) {
          throw new BizException(
            ERR.PRODUCT.IN_USE,
            `商品已有 ${recordCount} 条出入库流水，不可删除；可停用`,
          );
        }
        const refCount =
          (await findReferencedProductIds(tx, [productId])).get(productId) ?? 0;
        if (refCount > 0) {
          throw new BizException(
            ERR.PRODUCT.IN_USE,
            `商品已被 ${refCount} 条单据明细引用（销售/进货/退货/盘点），不可删除；可停用`,
          );
        }
        const inv = await tx.inventory.findUnique({
          where: { productId },
          select: { qty: true },
        });

        if (inv && !dec(inv.qty).isZero()) {
          throw new BizException(ERR.PRODUCT.HAS_STOCK, '商品仍有库存，不可删除；可停用');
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
        return finishWrite(tx, { success: true as const });
      },
    );
  }







  private async assertUnitExists(unitId: number, retained = false): Promise<void> {
    const unit = await this.prisma.unit.findUnique({
      where: { id: BigInt(unitId) },
      select: { name: true, status: true },
    });
    assertUnitUsable(unit, { retained });
  }


}
