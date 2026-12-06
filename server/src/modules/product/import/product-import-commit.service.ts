import { Injectable } from '@nestjs/common';
import {
  ERR,
  IMPORT_DUPLICATE_POLICY,
  IMPORT_ISSUE_SEVERITY,
  IMPORT_ROW_COMMIT_STATUS,
  IMPORT_ROW_STATUS,
  LOG_ACTIONS,
  LOG_MODULES,
  PRODUCT_FIELD_LABELS,
  ProductImportRowDtoSchema,
  normalizeCodeInput,
  type ImportCommitRequest,
  type ImportCommitResult,
  type ImportRowCommitResult,
} from '@butler/api-contracts';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { reserveAutoCodes } from '../item/product-code-dispenser.js';
import { ProductInsertService, toCreationInput } from '../item/product-insert.service.js';
import { OperationLogService } from '../../../common/logger/operation-log.service.js';
import { runInSavepoint, withWriteTx } from '../../../common/db/write-tx.js';
import { logger } from '../../../common/logger/logger.js';
import type { AuthUser } from '../../../common/security/auth-context.js';
import { splitImportAliases } from './import-rules.js';
import { analyzeImportRows, manualCodeOf } from './product-import-analysis.js';

const COLUMN_BY_CODE: Record<string, string> = {
  [ERR.PRODUCT.CODE_EXISTS]: PRODUCT_FIELD_LABELS.code,
  [ERR.PRODUCT.CODE_INVALID]: PRODUCT_FIELD_LABELS.code,
  [ERR.PRODUCT.NAME_DUPLICATED]: PRODUCT_FIELD_LABELS.name,
  [ERR.DICTIONARY.UNIT_NOT_FOUND]: PRODUCT_FIELD_LABELS.unitName,
  [ERR.DICTIONARY.UNIT_DISABLED]: PRODUCT_FIELD_LABELS.unitName,
  [ERR.DICTIONARY.BRAND_NOT_FOUND]: PRODUCT_FIELD_LABELS.brandName,
  [ERR.DICTIONARY.BRAND_DISABLED]: PRODUCT_FIELD_LABELS.brandName,
  [ERR.DICTIONARY.CATEGORY_NOT_FOUND]: PRODUCT_FIELD_LABELS.categoryPath,
};

@Injectable()
export class ProductImportCommitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inserter: ProductInsertService,
    private readonly opLog: OperationLogService,
  ) {}

  async commit(
    dto: ImportCommitRequest,
    operator: AuthUser,
  ): Promise<ImportCommitResult> {
    const policy = dto.options.duplicatePolicy ?? IMPORT_DUPLICATE_POLICY.ERROR;
    const reservedCodes = await this.reserveImportCodes(dto);

    return withWriteTx(this.prisma, { context: 'importCommit' }, async (tx) => {
      const { rows: states } = await analyzeImportRows(tx, dto.rows, policy);

      const results: ImportRowCommitResult[] = [];
      const importedNameKeys = new Set<string>();
      const importedCodes = new Set<string>();
      let autoCursor = 0;
      for (let i = 0; i < states.length; i += 1) {
        const state = states[i];
        const data = state.data;
        if (data == null || state.status === IMPORT_ROW_STATUS.ERROR) {
          results.push({
            row: state.row,
            status: IMPORT_ROW_COMMIT_STATUS.FAILED,
            code: null,
            productId: null,
            issues: state.issues.length
              ? state.issues
              : [
                  {
                    severity: IMPORT_ISSUE_SEVERITY.ERROR,
                    column: '_row',
                    code: ERR.PRODUCT.IMPORT_FIELD_INVALID,
                    message: '数据不完整',
                  },
                ],
          });
          continue;
        }
        if (state.duplicate && policy === IMPORT_DUPLICATE_POLICY.SKIP) {
          const alreadyImported =
            (state.duplicateKind === 'name' &&
              state.duplicateKey != null &&
              importedNameKeys.has(state.duplicateKey)) ||
            (state.duplicateKind === 'code' &&
              state.duplicateKey != null &&
              importedCodes.has(state.duplicateKey));
          if (alreadyImported) {
            results.push({
              row: state.row,
              status: IMPORT_ROW_COMMIT_STATUS.SKIPPED,
              code: manualCodeOf(state),
              productId: null,
              issues: state.issues,
            });
            continue;
          }
        }

        const manual = manualCodeOf(state);
        const origin = manual != null ? ('manual' as const) : ('auto' as const);
        const code = manual != null ? manual : reservedCodes[autoCursor++];
        try {
          const written = await runInSavepoint(tx, String(i), () =>
            this.inserter.applyCreation(
              tx,
              toCreationInput(
                {
                  name: data.name,
                  aliases: splitImportAliases(data.aliases),
                  spec: data.spec.trim() || null,
                  categoryId: state.categoryId,
                  brandId: state.brandId,
                  unitId: state.unitId as bigint,
                  salePrice: data.salePrice,
                  purchasePrice: data.purchasePrice,
                  minStock: data.minStock,
                  maxStock: data.maxStock,
                  remark: data.remark || null,
                  initialQty: data.initialQty,
                },
                { code, codeOrigin: origin, creatorId: operator.id },
              ),
              operator,
            ),
          );
          if (state.dupKey != null) importedNameKeys.add(state.dupKey);
          if (manual != null) importedCodes.add(manual.toLowerCase());
          results.push({
            row: state.row,
            status: IMPORT_ROW_COMMIT_STATUS.IMPORTED,
            code: written.code,
            productId: String(written.id),
            issues: state.issues,
          });
        } catch (e) {
          if (e instanceof BizException) {
            const duplicateSkipped =
              policy === IMPORT_DUPLICATE_POLICY.SKIP &&
              state.duplicate &&
              (e.bizCode === ERR.PRODUCT.NAME_DUPLICATED || e.bizCode === ERR.PRODUCT.CODE_EXISTS);
            const column = COLUMN_BY_CODE[e.bizCode] ?? PRODUCT_FIELD_LABELS.name;
            results.push({
              row: state.row,
              status: duplicateSkipped ? IMPORT_ROW_COMMIT_STATUS.SKIPPED : IMPORT_ROW_COMMIT_STATUS.FAILED,
              code: duplicateSkipped ? manualCodeOf(state) : null,
              productId: null,
              issues: [
                ...state.issues,
                {
                  severity: duplicateSkipped ? IMPORT_ISSUE_SEVERITY.WARNING : IMPORT_ISSUE_SEVERITY.ERROR,
                  column,
                  code: e.bizCode,
                  message: e.bizMessage,
                },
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
              status: IMPORT_ROW_COMMIT_STATUS.FAILED,
              code: null,
              productId: null,
              issues: [
                ...state.issues,
                {
                  severity: IMPORT_ISSUE_SEVERITY.ERROR,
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
      const imported = results.filter((r) => r.status === IMPORT_ROW_COMMIT_STATUS.IMPORTED).length;
      const failed = results.filter((r) => r.status === IMPORT_ROW_COMMIT_STATUS.FAILED).length;
      const skipped = results.filter((r) => r.status === IMPORT_ROW_COMMIT_STATUS.SKIPPED).length;

      await this.opLog.log(
        {
          userId: operator.id,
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
        },
        { tx },
      );

      return {
        results,
        summary: { total: results.length, imported, failed, skipped },
      };
    });
  }

  private async reserveImportCodes(dto: ImportCommitRequest): Promise<string[]> {
    const autoCount = dto.rows.reduce((count, raw) => {
      const parsed = ProductImportRowDtoSchema.safeParse(raw);
      return parsed.success && normalizeCodeInput(parsed.data.code) === '' ? count + 1 : count;
    }, 0);
    if (autoCount === 0) return [];
    return withWriteTx(this.prisma, { context: 'reserveAutoCodes' }, (tx) =>
      reserveAutoCodes(tx, autoCount),
    );
  }

}
