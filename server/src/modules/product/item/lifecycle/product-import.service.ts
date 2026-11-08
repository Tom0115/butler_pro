import { Injectable } from '@nestjs/common';
import {
  BRAND_STATUS,
  CATEGORY_MAX_LEVEL,
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
  PRODUCT_STATUS,
  ProductImportRowSchema,
  UNIT_STATUS,
  toCompareKey,
  normalizeCodeInput,
} from '@butler/api-contracts';
import type { JwtUserPayload } from '../../../auth/auth.decorators.js';
import { Prisma } from '../../../../generated/prisma-client/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { dupKeyOf } from '../shared/product-duplicate.js';
import { ProductInsertService } from '../write/product-insert.service.js';
import { disabledMessage, type MasterDataRow } from '../../master-data/master-data-name.js';
import { MasterDataBrandService } from '../../master-data/master-data-brand.service.js';
import { withProductCode } from '../write/product-code.js';
import { BizException } from '../../../../common/exceptions/biz.exception.js';
import { OperationLogService } from '../../../system/operation-log.service.js';
import { applyStatementBudget, businessTxOptions } from '../../../../common/db/statement-budget.js';
import { withWriteTx } from '../../../../common/crud/write-tx.js';
import { finishWrite } from '../../../../common/crud/complete.js';
import { dec } from '../../../../common/utils/money.js';
import { logger } from '../../../../common/logger/index.js';

@Injectable()
export class ProductImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opLog: OperationLogService,

    private readonly inserter: ProductInsertService,

    private readonly brands: MasterDataBrandService,
  ) {}

  async import(
    rawRows: unknown[],
    operator: JwtUserPayload,
    ip: string,
  ) {

    const rowNoOf = (raw: unknown, i: number): number => {
      const v = (raw as { row?: unknown } | null)?.row;
      return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : i + 1;
    };
    const parsed = rawRows.map((raw, i) => {
      const r = ProductImportRowSchema.safeParse(raw);
      return r.success
        ? ({ ok: true as const, row: rowNoOf(raw, i), data: r.data })
        : ({
            ok: false as const,
            row: rowNoOf(raw, i),
            name: typeof (raw as { name?: unknown })?.name === 'string' ? (raw as { name: string }).name : '',
            message: r.error.issues.map((x) => x.message).join('；'),
          });
    });

    const [categories, units, brands] = await Promise.all([
      this.prisma.category.findMany({ select: { id: true, name: true, parentId: true } }),
      this.prisma.unit.findMany({ select: { id: true, name: true, status: true } }),
      this.prisma.brand.findMany({ select: { id: true, name: true, status: true } }),
    ]);

    const unitByName = new Map(units.map((u) => [toCompareKey(u.name), u]));

    const brandByName = new Map<string, MasterDataRow>(brands.map((b) => [toCompareKey(b.name), b]));

    const categoryIndex = new Map<string, bigint>();
    for (const c of categories) {
      categoryIndex.set(`${c.parentId ?? 0n}\u0001${toCompareKey(c.name)}`, c.id);
    }

    const dupKeyRows = new Map<string, number>();
    const createdBrandIds: bigint[] = [];

    const wantedCodes = parsed
      .flatMap((p) => (p.ok ? [normalizeCodeInput(p.data.code)] : []))
      .filter((c) => c !== '');
    const usedCodes = new Set<string>();
    if (wantedCodes.length > 0) {

      const existing = await this.prisma.$queryRaw<Array<{ code: string }>>(
        Prisma.sql`SELECT "code" FROM "products" WHERE lower("code") IN (${Prisma.join(
          wantedCodes.map((c) => c.toLowerCase()),
        )})`,
      );
      for (const row of existing) usedCodes.add(row.code.toLowerCase());
    }

    const results: Array<{
      row: number;
      name: string;
      code: string | null;
      success: boolean;
      message: string;
    }> = [];

    let dupSkippedRows = 0;
    let systemErrorRows = 0;

    for (const p of parsed) {
      if (!p.ok) {
        results.push({ row: p.row, name: p.name, code: null, success: false, message: p.message });
        continue;
      }
      const r = p.data;
      const rowNo = p.row;
      try {
        if (r.minStock != null && r.maxStock != null && dec(r.minStock).gt(dec(r.maxStock))) {
          throw new BizException(ERR.VALIDATION.FAILED, '库存下限不能大于上限');
        }

        const segs = r.categoryPath.split('/').map((s) => s.trim()).filter(Boolean);

        if (segs.length > CATEGORY_MAX_LEVEL) {
          throw new BizException(
            ERR.VALIDATION.FAILED,
            `分类路径"${r.categoryPath}"共 ${segs.length} 级，最多 ${CATEGORY_MAX_LEVEL} 级`,
          );
        }
        let categoryId: bigint | null = null;
        if (segs.length) {
          let parentId: bigint | null = null;
          for (const seg of segs) {
            const foundId = categoryIndex.get(`${parentId ?? 0n}\u0001${toCompareKey(seg)}`);
            if (foundId === undefined) {
              throw new BizException(
                ERR.VALIDATION.FAILED,
                `分类路径"${r.categoryPath}"不存在（各级用 / 分隔，最多 ${CATEGORY_MAX_LEVEL} 级）`,
              );
            }
            parentId = foundId;
          }
          categoryId = parentId;
        }

        const unit = unitByName.get(toCompareKey(r.unitName));
        if (!unit) {
          throw new BizException(
            ERR.VALIDATION.FAILED,
            `单位"${r.unitName}"不存在，请先在单位管理中添加`,
          );
        }
        if (unit.status === UNIT_STATUS.DISABLED) {
          throw new BizException(ERR.VALIDATION.FAILED, disabledMessage('单位', r.unitName));
        }
        const unitId = unit.id;

        let brandId: bigint | null = null;
        if (r.brandName.trim()) {

          const name = r.brandName.trim();
          const key = toCompareKey(name);
          let brand = brandByName.get(key);
          if (brand == null) {
            const ensured = await this.brands.ensure({ name }, operator, ip);
            if (ensured.created) createdBrandIds.push(BigInt(ensured.id));
            brand = { id: BigInt(ensured.id), name: ensured.name, status: BRAND_STATUS.ENABLED };
            brandByName.set(key, brand);
          }
          if (brand.status === BRAND_STATUS.DISABLED) {
            throw new BizException(ERR.VALIDATION.FAILED, disabledMessage('品牌', name));
          }
          brandId = brand.id;
        }

        const manualCode = normalizeCodeInput(r.code);

        const codeGenerated = manualCode === '';
        if (manualCode) {
          if (usedCodes.has(manualCode.toLowerCase())) {
            throw new BizException(ERR.VALIDATION.FAILED, `编码"${manualCode}"已存在`);
          }
          usedCodes.add(manualCode.toLowerCase());
        }

        const spec = r.spec.trim() || null;
        const name = r.name.trim();
        const dupKey = dupKeyOf(name, spec, brandId);
        const dupRowNo = dupKeyRows.get(dupKey);
        if (dupRowNo != null) {
          throw new BizException(
            ERR.VALIDATION.FAILED,
            `与本批第 ${dupRowNo} 行重名（同名同规格），本行未导入`,
          );
        }

        const aliases = r.aliases
          ? r.aliases.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
          : [];

        const written = await withProductCode(this.prisma, {
          auto: codeGenerated,
          manualCode,
          write: (code) => {

            if (codeGenerated) usedCodes.add(code.toLowerCase());
            return this.prisma.$transaction(async (tx) => {
              await applyStatementBudget(tx);
              return this.inserter.insert(
                tx,
                {
                  code,
                  name,
                  aliases,
                  spec,
                  categoryId,
                  brandId,
                  unitId,
                  salePrice: r.salePrice,
                  purchasePrice: r.purchasePrice,
                  minStock: r.minStock ?? null,
                  maxStock: r.maxStock ?? null,
                  status: PRODUCT_STATUS.ENABLED,
                  remark: null,
                  initialQty: r.initialQty ?? null,
                  creatorId: BigInt(operator.sub),
                },
                { codeGenerated },
                operator,
              );
            }, businessTxOptions());
          },
        });

        const code = written.code;

        dupKeyRows.set(dupKey, rowNo);

        results.push({ row: rowNo, name, code, success: true, message: '' });
      } catch (e) {
        if (e instanceof BizException) {
          let dupCode: string | undefined;
          if (e.bizCode === ERR.PRODUCT.NAME_DUPLICATED) {
            dupSkippedRows += 1;
            const dupKey = (e.bizDetails as { dupKey?: string } | undefined)?.dupKey;
            if (dupKey != null) {
              dupCode = (
                await this.prisma.product.findUnique({ where: { dupKey }, select: { code: true } })
              )?.code;
            }
          }
          results.push({
            row: rowNo,
            name: r.name,
            code: null,
            success: false,
            message:
              dupCode != null
                ? `已存在同名同规格商品（编码 ${dupCode}），本行未导入`
                : e.bizMessage,
          });
        } else {
          systemErrorRows += 1;
          logger.error('商品导入行处理失败（系统错误，该行未导入）', {
            row: rowNo,
            name: r.name,
            error: e instanceof Error ? e.message : String(e),
          });
          results.push({
            row: rowNo,
            name: r.name,
            code: null,
            success: false,
            message: '系统处理失败，请稍后重试（该行未导入）',
          });
        }
      }
    }

    for (const brandId of createdBrandIds) {
      try {
        const used = await this.prisma.product.count({ where: { brandId } });
        if (used === 0) await this.prisma.brand.delete({ where: { id: brandId } });
      } catch {

      }
    }

    results.sort((a, b) => a.row - b.row);

    const successCount = results.filter((r) => r.success).length;
    const failCount = results.length - successCount;

    return withWriteTx(this.prisma, { context: 'productImport' }, async (tx) => {
      await this.opLog.log(
        {
          userId: BigInt(operator.sub),
          username: operator.username,
          module: LOG_MODULES.PRODUCT,
          action: LOG_ACTIONS.PRODUCT_IMPORT,
          targetDesc: `商品批量导入（成功 ${successCount} / 失败 ${failCount}）`,
          detail: {
            successCount,
            failCount,
            ...(dupSkippedRows ? { duplicateSkippedRows: dupSkippedRows } : {}),
            ...(systemErrorRows ? { systemErrorRows } : {}),
          },
          ip,
        },
        { tx },
      );
      return finishWrite(tx, { results, successCount, failCount });
    });
  }
}
