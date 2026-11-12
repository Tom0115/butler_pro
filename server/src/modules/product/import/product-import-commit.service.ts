import { Injectable } from '@nestjs/common';
import {
  BRAND_STATUS,
  ERR,
  IDEMPOTENCY_SCOPE,
  LOG_ACTIONS,
  LOG_MODULES,
  PRODUCT_STATUS,
  ProductImportRowSchema,
  UNIT_STATUS,
  normalizeCodeInput,
  type ImportCommitRequest,
  type ImportCommitResult,
  type ImportIssue,
  type ImportRowCommitResult,
  type ProductImportRowDto,
} from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { normalizeForDup } from '../../../common/utils/name-dup.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { assertCodeShape, dupKeyOf, reserveAutoCodes, withProductCode } from '../item/product-shared.js';
import { ProductInsertService } from '../item/product-insert.service.js';
import { disabledMessage } from '../master-data/master-data-shared.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { withIdempotency } from '../../../common/idempotency-lite/with-idempotency.js';
import { hashIdempotencyRequest } from '../../../common/idempotency-lite/request-hash.js';
import { logger } from '../../../common/logger/index.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import {
  categoryPathShapeIssue,
  detectFileCodeDuplicates,
  excelRowOf,
  fileDupKeyOf,
  isMinGreaterThanMax,
  mapZodIssues,
  splitCategoryPath,
  splitImportAliases,
} from './import-rules.js';

const COLUMN_BY_CODE: Record<string, string> = {
  [ERR.PRODUCT.CODE_EXISTS]: '编码',
  [ERR.PRODUCT.CODE_INVALID]: '编码',
  [ERR.PRODUCT.NAME_DUPLICATED]: '商品名称',
  [ERR.PRODUCT.UNIT_NOT_FOUND]: '单位名称',
  [ERR.PRODUCT.UNIT_DISABLED]: '单位名称',
  [ERR.PRODUCT.BRAND_NOT_FOUND]: '品牌',
  [ERR.PRODUCT.BRAND_DISABLED]: '品牌',
  [ERR.PRODUCT.CATEGORY_NOT_FOUND]: '分类',
};

interface RowState {
  row: number;
  data: ProductImportRowDto;
  issues: ImportIssue[];
  duplicate: boolean;
  codeNorm: string;
  codeInvalid: boolean;
  brandOk: boolean;
  brandId: bigint | null;
  categoryId: bigint | null;
  unitId: bigint | null;
  dupKey: string | null;
}

function hasError(issues: ImportIssue[]): boolean {
  return issues.some((i) => i.severity === 'error');
}

async function runInSavepoint<T>(
  tx: Prisma.TransactionClient,
  name: string,
  fn: () => Promise<T>,
): Promise<T> {
  const sp = `sp_import_${name}`;
  await tx.$executeRawUnsafe(`SAVEPOINT ${sp}`);
  try {
    const value = await fn();
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
    return value;
  } catch (e) {
    await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
    throw e;
  }
}

@Injectable()
export class ProductImportCommitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inserter: ProductInsertService,
    private readonly opLog: OperationLogService,
  ) {}

  private async reserveAutoCodesFor(
    dto: ImportCommitRequest,
    operator: JwtUserPayload,
  ): Promise<string[]> {
    const autoCount = dto.rows.reduce((count, raw) => {
      const parsed = ProductImportRowSchema.safeParse(raw);
      return parsed.success && normalizeCodeInput(parsed.data.code) === '' ? count + 1 : count;
    }, 0);
    if (autoCount === 0) return [];
    const existing = await this.prisma.idempotencyKey.findUnique({
      where: {
        userId_scope_key: {
          userId: BigInt(operator.sub),
          scope: IDEMPOTENCY_SCOPE.PRODUCT_IMPORT_COMMIT,
          key: dto.idempotencyKey,
        },
      },
      select: { id: true },
    });
    if (existing) return [];
    return this.prisma.$transaction((tx) => reserveAutoCodes(tx, autoCount), {
      maxWait: 2000,
      timeout: 5000,
    });
  }

  async commit(
    dto: ImportCommitRequest,
    operator: JwtUserPayload,
    ip: string,
  ): Promise<ImportCommitResult> {
    const policy = dto.options.duplicatePolicy ?? 'error';
    const requestHash = hashIdempotencyRequest(dto);
    const reservedCodes = await this.reserveAutoCodesFor(dto, operator);

    return withIdempotency(
      this.prisma,
      {
        userId: BigInt(operator.sub),
        scope: IDEMPOTENCY_SCOPE.PRODUCT_IMPORT_COMMIT,
        key: dto.idempotencyKey,
        requestHash,
      },
      async (tx) => {
        const states: RowState[] = [];
        dto.rows.forEach((raw, i) => {
          const row = excelRowOf(raw, i);
          const parsed = ProductImportRowSchema.safeParse(raw);
          if (!parsed.success) {
            states.push({
              row,
              data: null as unknown as ProductImportRowDto,
              issues: mapZodIssues(parsed.error),
              duplicate: false,
              codeNorm: '',
              codeInvalid: false,
              brandOk: false,
              brandId: null,
              categoryId: null,
              unitId: null,
              dupKey: null,
            });
            return;
          }
          states.push({
            row,
            data: parsed.data,
            issues: [],
            duplicate: false,
            codeNorm: normalizeCodeInput(parsed.data.code),
            codeInvalid: false,
            brandOk: true,
            brandId: null,
            categoryId: null,
            unitId: null,
            dupKey: null,
          });
        });

        this.markFileDuplicates(states, policy);

        const categories = await tx.category.findMany({
          select: { id: true, name: true, parentId: true },
        });
        const units = await tx.unit.findMany({
          select: { id: true, name: true, status: true },
        });
        const brands = await tx.brand.findMany({
          select: { id: true, name: true, status: true },
        });
        const unitByKey = new Map(units.map((u) => [normalizeForDup(u.name), u]));
        const brandByKey = new Map(brands.map((b) => [normalizeForDup(b.name), b]));
        const categoryIndex = new Map<string, bigint>();
        for (const c of categories) {
          categoryIndex.set(`${c.parentId ?? 0n}\u0001${normalizeForDup(c.name)}`, c.id);
        }

        for (const state of states) {
          if (!state.data) continue;
          this.resolveReferences(state, unitByKey, brandByKey, categoryIndex);
        }

        this.markFileCodeDuplicates(states);

        const codeValues = Array.from(
          new Set(
            states
              .filter((s) => s.data && s.codeNorm && !s.codeInvalid)
              .map((s) => s.codeNorm.toLowerCase()),
          ),
        );
        const usedCodes = new Set<string>();
        if (codeValues.length > 0) {
          const existing = await tx.$queryRaw<Array<{ code: string }>>(
            Prisma.sql`SELECT "code" FROM "products" WHERE lower("code") IN (${Prisma.join(codeValues)})`,
          );
          for (const row of existing) usedCodes.add(row.code.toLowerCase());
        }

        const dupKeyValues = Array.from(
          new Set(states.filter((s) => s.data && s.dupKey != null).map((s) => s.dupKey as string)),
        );
        const existingDupKeys = new Set<string>();
        if (dupKeyValues.length > 0) {
          const existing = await tx.$queryRaw<Array<{ dup_key: string }>>(
            Prisma.sql`SELECT "dup_key" FROM "products" WHERE "dup_key" IN (${Prisma.join(dupKeyValues)})`,
          );
          for (const row of existing) existingDupKeys.add(row.dup_key);
        }

        for (const state of states) {
          if (!state.data) continue;
          if (state.codeNorm && !state.codeInvalid && usedCodes.has(state.codeNorm.toLowerCase())) {
            state.issues.push({
              severity: 'error',
              column: '编码',
              code: ERR.PRODUCT.CODE_EXISTS,
              message: `编码"${state.codeNorm}"已存在`,
            });
          }
          if (state.dupKey != null && existingDupKeys.has(state.dupKey)) {
            state.issues.push({
              severity: policy === 'skip' ? 'warning' : 'error',
              column: '商品名称',
              code: ERR.PRODUCT.NAME_DUPLICATED,
              message:
                policy === 'skip'
                  ? '已存在同名同规格商品，已跳过该行'
                  : '已存在同名同规格商品，请修改规格/品牌，或改用跳过策略',
            });
            state.duplicate = true;
          }
        }

        const results: ImportRowCommitResult[] = [];
        let autoCursor = 0;
        for (let i = 0; i < states.length; i += 1) {
          const state = states[i];
          if (!state.data || hasError(state.issues)) {
            results.push({
              row: state.row,
              status: 'failed',
              code: null,
              productId: null,
              issues: state.issues.length
                ? state.issues
                : [
                    {
                      severity: 'error',
                      column: '_row',
                      code: ERR.PRODUCT.IMPORT_FIELD_INVALID,
                      message: '数据不完整',
                    },
                  ],
            });
            continue;
          }
          if (state.duplicate && policy === 'skip') {
            results.push({
              row: state.row,
              status: 'skipped',
              code: state.codeNorm || null,
              productId: null,
              issues: state.issues,
            });
            continue;
          }

          const data = state.data;
          const codeGenerated = state.codeNorm === '';
          const buildInput = (code: string) => ({
            code,
            name: data.name,
            aliases: splitImportAliases(data.aliases),
            spec: data.spec.trim() || null,
            categoryId: state.categoryId,
            brandId: state.brandId,
            unitId: state.unitId as bigint,
            salePrice: data.salePrice,
            purchasePrice: data.purchasePrice ?? null,
            minStock: data.minStock ?? null,
            maxStock: data.maxStock ?? null,
            status: PRODUCT_STATUS.ENABLED,
            remark: data.remark || null,
            initialQty: data.initialQty ?? null,
            creatorId: BigInt(operator.sub),
          });
          try {
            const reserved = codeGenerated ? reservedCodes[autoCursor] : undefined;
            if (codeGenerated) autoCursor += 1;
            const written =
              reserved != null
                ? await runInSavepoint(tx, String(i), () =>
                    this.inserter.insert(tx, buildInput(reserved), { codeGenerated: true }, operator),
                  )
                : await withProductCode(tx, {
                    auto: codeGenerated,
                    manualCode: codeGenerated ? null : state.codeNorm,
                    write: (code) =>
                      runInSavepoint(tx, String(i), () =>
                        this.inserter.insert(tx, buildInput(code), { codeGenerated }, operator),
                      ),
                  });
            results.push({
              row: state.row,
              status: 'imported',
              code: written.code,
              productId: String(written.id),
              issues: state.issues,
            });
          } catch (e) {
            if (e instanceof BizException) {
              const column = COLUMN_BY_CODE[e.bizCode] ?? '商品名称';
              results.push({
                row: state.row,
                status: 'failed',
                code: null,
                productId: null,
                issues: [
                  ...state.issues,
                  { severity: 'error', column, code: e.bizCode, message: e.bizMessage },
                ],
              });
            } else {
              logger.error('商品导入提交行处理失败（系统错误，该行未导入）', {
                row: state.row,
                name: data.name,
                error: e instanceof Error ? e.message : String(e),
              });
              results.push({
                row: state.row,
                status: 'failed',
                code: null,
                productId: null,
                issues: [
                  ...state.issues,
                  {
                    severity: 'error',
                    column: '_row',
                    code: ERR.PRODUCT.IMPORT_SYSTEM_ERROR,
                    message: '系统处理失败，请稍后重试（该行未导入）',
                  },
                ],
              });
            }
          }
        }

        results.sort((a, b) => a.row - b.row);
        const imported = results.filter((r) => r.status === 'imported').length;
        const failed = results.filter((r) => r.status === 'failed').length;
        const skipped = results.filter((r) => r.status === 'skipped').length;

        await this.opLog.log(
          {
            userId: BigInt(operator.sub),
            username: operator.username,
            module: LOG_MODULES.PRODUCT,
            action: LOG_ACTIONS.PRODUCT_IMPORT,
            targetDesc: `商品批量导入（本片：成功 ${imported} / 失败 ${failed} / 跳过 ${skipped}）`,
            detail: {
              chunkTotal: results.length,
              imported,
              failed,
              skipped,
              duplicatePolicy: policy,
            },
            ip,
          },
          { tx },
        );

        return {
          response: {
            results,
            summary: { total: results.length, imported, failed, skipped },
          },
        };
      },
    );
  }

  private markFileDuplicates(states: RowState[], policy: 'error' | 'skip'): void {
    const groups = new Map<string, RowState[]>();
    for (const state of states) {
      if (!state.data) continue;
      const key = fileDupKeyOf(state.data.name, state.data.spec, state.data.brandName);
      const arr = groups.get(key);
      if (arr) arr.push(state);
      else groups.set(key, [state]);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      group.forEach((state, index) => {
        if (policy === 'skip' && index === 0) return;
        state.duplicate = true;
        const others = group
          .filter((x) => x !== state)
          .map((x) => x.row)
          .sort((a, b) => a - b);
        state.issues.push({
          severity: policy === 'skip' ? 'warning' : 'error',
          column: '商品名称',
          code: ERR.PRODUCT.IMPORT_DUP_IN_FILE,
          message: `与文件内第 ${others.join('、')} 行重名（同名同规格同品牌）${
            policy === 'skip' ? '，已跳过' : '，请合并或修正'
          }`,
        });
      });
    }
  }

  private markFileCodeDuplicates(states: RowState[]): void {
    const dups = detectFileCodeDuplicates(
      states.map((state) => ({
        row: state.row,
        codeNorm: state.data ? state.codeNorm : '',
        codeInvalid: state.codeInvalid,
      })),
    );
    dups.forEach((prevRow, index) => {
      states[index].issues.push({
        severity: 'error',
        column: '编码',
        code: ERR.PRODUCT.CODE_EXISTS,
        message: `与文件内第 ${prevRow} 行编码重复`,
      });
    });
  }

  private resolveReferences(
    state: RowState,
    unitByKey: Map<string, { id: bigint; name: string; status: string }>,
    brandByKey: Map<string, { id: bigint; name: string; status: string }>,
    categoryIndex: Map<string, bigint>,
  ): void {
    const data = state.data;

    if (isMinGreaterThanMax(data.minStock, data.maxStock)) {
      state.issues.push({
        severity: 'error',
        column: '库存下限',
        code: ERR.PRODUCT.IMPORT_MIN_GT_MAX,
        message: '库存下限不能大于上限',
      });
    }

    const segs = splitCategoryPath(data.categoryPath);
    const categoryShapeIssue = categoryPathShapeIssue(segs);
    if (categoryShapeIssue) {
      state.issues.push({
        severity: 'error',
        column: '分类',
        code: categoryShapeIssue.code,
        message: categoryShapeIssue.message,
      });
    } else if (segs.length) {
      let parentId: bigint | null = null;
      let missingAt = 0;
      let missingName = '';
      for (let s = 0; s < segs.length; s += 1) {
        const found = categoryIndex.get(`${parentId ?? 0n}\u0001${normalizeForDup(segs[s])}`);
        if (found === undefined) {
          missingAt = s + 1;
          missingName = segs[s];
          break;
        }
        parentId = found;
      }
      if (missingAt > 0) {
        state.issues.push({
          severity: 'error',
          column: '分类',
          code: ERR.PRODUCT.CATEGORY_NOT_FOUND,
          message: `分类路径"${data.categoryPath}"不存在（第 ${missingAt} 级「${missingName}」缺失）`,
        });
      } else {
        state.categoryId = parentId;
      }
    }

    const unit = unitByKey.get(normalizeForDup(data.unitName));
    if (!unit) {
      state.issues.push({
        severity: 'error',
        column: '单位名称',
        code: ERR.PRODUCT.UNIT_NOT_FOUND,
        message: `单位"${data.unitName}"不存在，请先在单位管理中添加`,
      });
    } else if (unit.status === UNIT_STATUS.DISABLED) {
      state.issues.push({
        severity: 'error',
        column: '单位名称',
        code: ERR.PRODUCT.UNIT_DISABLED,
        message: disabledMessage('单位', data.unitName),
      });
    } else {
      state.unitId = unit.id;
    }

    const brandName = data.brandName.trim();
    if (brandName) {
      const brand = brandByKey.get(normalizeForDup(brandName));
      if (!brand) {
        state.brandOk = false;
        state.issues.push({
          severity: 'error',
          column: '品牌',
          code: ERR.PRODUCT.BRAND_NOT_FOUND,
          message: `品牌"${brandName}"不存在，请先在品牌管理中添加`,
        });
      } else if (brand.status === BRAND_STATUS.DISABLED) {
        state.brandOk = false;
        state.issues.push({
          severity: 'error',
          column: '品牌',
          code: ERR.PRODUCT.BRAND_DISABLED,
          message: disabledMessage('品牌', brandName),
        });
      } else {
        state.brandId = brand.id;
      }
    }

    if (state.codeNorm && !state.codeInvalid) {
      try {
        assertCodeShape(state.codeNorm);
      } catch (e) {
        state.codeInvalid = true;
        state.issues.push({
          severity: 'error',
          column: '编码',
          code: ERR.PRODUCT.CODE_INVALID,
          message: e instanceof BizException ? e.bizMessage : '编码不合法',
        });
      }
    }

    state.dupKey = state.brandOk
      ? dupKeyOf(data.name, data.spec.trim() || null, state.brandId)
      : null;
  }
}
