import { Injectable } from '@nestjs/common';
import {
  ERR,
  LOG_ACTIONS,
  LOG_MODULES,
} from '@butler/api-contracts';
import type { JwtUserPayload } from '../auth/auth.decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { normalizeForDup } from './product-duplicate.js';
import { buildSearchText } from './search-text.js';
import { guardDb } from '../../common/prisma/guard-db.js';
import { costText, dec, moneyText } from '../../common/utils/money.js';
import { OperationLogService } from '../system/operation-log.service.js';

/**
 * 商品 Excel 批量导入用例（REQUIREMENTS 3.1，M2 附带）：
 * 逐行独立事务，单行失败不影响其他行（逐行反馈成功/失败原因）。
 * 分类/单位按名称解析，品牌顺手新建；编码空则自动生成；
 * 同启用商品 名称+规格+品牌 全同行判失败（与建档防重同口径）。
 */
@Injectable()
export class ProductImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly opLog: OperationLogService,
  ) {}


  /**
   * 逐行独立事务导入，单行失败不影响其他行（逐行反馈成功/失败原因）。
   * 分类/单位按名称精确解析，品牌不存在则顺手新建；
   * 编码空则自动生成；同启用商品 名称+规格+品牌 全同行判失败（与建档防重同口径）。
   */
  async import(
    rows: Array<{
      code: string;
      name: string;
      aliases: string;
      categoryPath: string;
      brandName: string;
      spec: string;
      unitName: string;
      costPrice?: string;
      salePrice: string;
      initialQty?: string;
      minStock?: string;
      maxStock?: string;
    }>,
    operator: JwtUserPayload,
    ip: string,
  ) {
    // 预加载解析字典（分类两级全量 / 单位 / 品牌全量），避免逐行查库
    const [categories, units, brands] = await Promise.all([
      this.prisma.category.findMany({ select: { id: true, name: true, parentId: true } }),
      this.prisma.unit.findMany({ select: { id: true, name: true } }),
      this.prisma.brand.findMany({ select: { id: true, name: true } }),
    ]);
    const unitByName = new Map(units.map((u) => [u.name, u.id]));
    const brandByName = new Map(brands.map((b) => [b.name, b.id]));

    const norm = (s: string) => normalizeForDup(s);
    const categoryByPath = new Map<string, bigint>();
    for (const c of categories) {
      const path =
        c.parentId != null
          ? `${categories.find((p) => p.id === c.parentId)?.name ?? ''}/${c.name}`
          : c.name;
      categoryByPath.set(path, c.id);
    }

    // 已有启用商品的防重索引（name+spec+brand）
    const existing = await this.prisma.product.findMany({
      where: { status: 'enabled' },
      select: {
        name: true,
        spec: true,
        brandId: true,
        brand: { select: { name: true } },
      },
    });
    const dupKey = (name: string, spec: string | null, brandName: string | null) =>
      `${norm(name)}|${norm(spec ?? '')}|${norm(brandName ?? '')}`;
    const existingKeys = new Set(
      existing.map((e) => dupKey(e.name, e.spec, e.brand?.name ?? null)),
    );

    // 编码：起始 = 现有纯数字最大值，行内递增；已占用的手填编码进黑名单
    const maxRows = await this.prisma.$queryRaw<Array<{ max: string | null }>>`
      SELECT COALESCE(MAX(code::bigint)::text, '1000') AS max FROM products WHERE code ~ '^[0-9]+$'
    `;
    let nextAutoCode = BigInt(maxRows[0]?.max ?? '1000');
    const usedCodes = new Set(
      (
        await this.prisma.product.findMany({
          where: { code: { in: rows.map((r) => r.code).filter((c) => /^\d+$/.test(c)) } },
          select: { code: true },
        })
      ).map((r) => r.code),
    );

    const results: Array<{
      row: number;
      name: string;
      code: string | null;
      success: boolean;
      message: string;
    }> = [];

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const rowNo = i + 1;
      try {
        // 1. 解析分类（"大类"或"大类/小类"）
        const catPath = r.categoryPath.includes('/')
          ? r.categoryPath.split('/').map((s) => s.trim()).filter(Boolean).join('/')
          : r.categoryPath.trim();
        const categoryId = categoryByPath.get(catPath) ?? categoryByPath.get(r.categoryPath.trim());
        if (!categoryId) {
          throw new Error(`分类"${r.categoryPath}"不存在（格式：大类 或 大类/小类）`);
        }

        // 2. 解析单位
        const unitId = unitByName.get(r.unitName.trim());
        if (!unitId) {
          throw new Error(`单位"${r.unitName}"不存在，请先在单位管理中添加`);
        }

        // 3. 解析/新建品牌
        let brandId: bigint | null = null;
        let brandName: string | null = null;
        if (r.brandName.trim()) {
          const name = r.brandName.trim();
          const known = brandByName.get(name);
          if (known) {
            brandId = known;
          } else {
            const created = await this.prisma.brand.create({
              data: { name, creatorId: BigInt(operator.sub) },
              select: { id: true, name: true },
            });
            brandByName.set(name, created.id);
            brandId = created.id;
          }
          brandName = name;
        }

        // 4. 编码
        let code = r.code.trim();
        if (code) {
          if (!/^\d+$/.test(code)) throw new Error(`编码"${code}"须为纯数字`);
          if (usedCodes.has(code)) throw new Error(`编码"${code}"已存在`);
        } else {
          do {
            nextAutoCode += 1n;
          } while (usedCodes.has(nextAutoCode.toString()));
          code = nextAutoCode.toString();
        }
        usedCodes.add(code);

        // 5. 防重（与建档防重强提示同口径）
        const spec = r.spec.trim() || null;
        if (existingKeys.has(dupKey(r.name.trim(), spec, brandName))) {
          throw new Error(`已存在高度疑似重复的商品（名称+规格+品牌相同）`);
        }

        // 6. 建档 + 期初库存（行级独立事务）
        const aliases = r.aliases
          ? r.aliases.split(/[,，、]/).map((s) => s.trim()).filter(Boolean)
          : [];
        const searchText = buildSearchText({
          name: r.name.trim(),
          code,
          spec,
          brandName,
          aliases,
        });
        await this.prisma.$transaction(async (tx) => {
          const row = await guardDb(
            () =>
              tx.product.create({
                data: {
                  code,
                  name: r.name.trim(),
                  aliases: aliases.length ? aliases.join(',') : null,
                  searchText,
                  categoryId,
                  brandId,
                  spec,
                  unitId,
                  salePrice: moneyText(r.salePrice),
                  minSalePrice: null,
                  minStock: r.minStock != null ? moneyText(r.minStock) : null,
                  maxStock: r.maxStock != null ? moneyText(r.maxStock) : null,
                  avgCost: r.costPrice != null ? costText(r.costPrice) : null,
                  status: 'enabled',
                  remark: null,
                  creatorId: BigInt(operator.sub),
                },
                select: { id: true },
              }),
            { unique: { code: ERR.PRODUCT.CODE_EXISTS, message: `商品编码"${code}"已存在` } },
          );
          if (r.initialQty != null && dec(r.initialQty).gt(0)) {
            await this.inventory.initStock(tx, {
              productId: Number(row.id),
              qty: r.initialQty,
              operatorId: Number(operator.sub),
            });
          }
        });

        existingKeys.add(dupKey(r.name.trim(), spec, brandName));
        results.push({ row: rowNo, name: r.name.trim(), code, success: true, message: '' });
      } catch (e) {
        results.push({
          row: rowNo,
          name: r.name,
          code: null,
          success: false,
          message: e instanceof Error ? e.message : '导入失败',
        });
      }
    }

    const successCount = results.filter((r) => r.success).length;
    await this.opLog.log({
      userId: BigInt(operator.sub),
      username: operator.username,
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_IMPORT,
      targetDesc: `商品批量导入（成功 ${successCount} / 失败 ${results.length - successCount}）`,
      detail: { successCount, failCount: results.length - successCount },
      ip,
    });
    return {
      results,
      successCount,
      failCount: results.length - successCount,
    };
  }
}
