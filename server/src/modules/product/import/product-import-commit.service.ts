import { Injectable } from '@nestjs/common';
import {
  ERR,
  IDEMPOTENCY_SCOPE,
  LOG_ACTIONS,
  LOG_MODULES,
  PRODUCT_STATUS,
  ProductImportRowSchema,
  normalizeCodeInput,
  type ImportCommitRequest,
  type ImportCommitResult,
  type ImportRowCommitResult,
  type ProductImportRowDto,
} from '@butler/api-contracts';
import { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { reserveAutoCodes } from '../item/product-code.js';
import {
  ProductInsertService,
  buildInsertInput,
  type InsertProductInput,
} from '../item/product-insert.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { withIdempotency } from '../../../common/idempotency-lite/with-idempotency.js';
import { withBusinessTx } from '../../../common/db/business-tx.js';
import { hashIdempotencyRequest } from '../../../common/idempotency-lite/request-hash.js';
import { logger } from '../../../common/logger/index.js';
import { runInSavepoint } from '../../../common/db/savepoint.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { splitImportAliases } from './import-rules.js';
import { analyzeImportRows, type ImportAnalysisRow } from './product-import-analysis.js';
import { importRowHasError } from './import-rules.js';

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

@Injectable()
export class ProductImportCommitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inserter: ProductInsertService,
    private readonly opLog: OperationLogService,
  ) {}

  async commit(
    dto: ImportCommitRequest,
    operator: JwtUserPayload,
  ): Promise<ImportCommitResult> {
    const policy = dto.options.duplicatePolicy ?? 'error';
    const requestHash = hashIdempotencyRequest(dto);

    return withIdempotency(
      this.prisma,
      {
        userId: BigInt(operator.sub),
        scope: IDEMPOTENCY_SCOPE.PRODUCT_IMPORT_COMMIT,
        key: dto.idempotencyKey,
        requestHash,
      },
      async (tx, reservedCodes) => {
        const { rows: states } = await analyzeImportRows(tx, dto.rows, policy);

        const results: ImportRowCommitResult[] = [];
        const importedNameKeys = new Set<string>();
        const importedCodes = new Set<string>();
        let autoCursor = 0;
        for (let i = 0; i < states.length; i += 1) {
          const state = states[i];
          const data = state.data;
          if (!data || importRowHasError(state.issues)) {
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
                status: 'skipped',
                code: state.codeNorm || null,
                productId: null,
                issues: state.issues,
              });
              continue;
            }
          }

          const codeGenerated = state.codeNorm === '';
          const code = codeGenerated ? reservedCodes[autoCursor++] : state.codeNorm;
          const input = this.buildImportInput(state, data, code, BigInt(operator.sub));
          try {
            const written = await runInSavepoint(tx, String(i), () =>
              this.inserter.insert(tx, input, { codeGenerated }, operator),
            );
            if (state.dupKey != null) importedNameKeys.add(state.dupKey);
            if (state.codeNorm) importedCodes.add(state.codeNorm.toLowerCase());
            results.push({
              row: state.row,
              status: 'imported',
              code: written.code,
              productId: String(written.id),
              issues: state.issues,
            });
          } catch (e) {
            if (e instanceof BizException) {
              const duplicateSkipped =
                policy === 'skip' &&
                state.duplicate &&
                (e.bizCode === ERR.PRODUCT.NAME_DUPLICATED || e.bizCode === ERR.PRODUCT.CODE_EXISTS);
              const column = COLUMN_BY_CODE[e.bizCode] ?? '商品名称';
              results.push({
                row: state.row,
                status: duplicateSkipped ? 'skipped' : 'failed',
                code: duplicateSkipped ? state.codeNorm || null : null,
                productId: null,
                issues: [
                  ...state.issues,
                  {
                    severity: duplicateSkipped ? 'warning' : 'error',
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
      () => this.reserveImportCodes(dto),
    );
  }

  private buildImportInput(
    state: ImportAnalysisRow,
    data: ProductImportRowDto,
    code: string,
    creatorId: bigint,
  ): InsertProductInput {
    return buildInsertInput(
      {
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
        creatorId,
      },
      code,
    );
  }

  private async reserveImportCodes(dto: ImportCommitRequest): Promise<string[]> {
    const autoCount = dto.rows.reduce((count, raw) => {
      const parsed = ProductImportRowSchema.safeParse(raw);
      return parsed.success && normalizeCodeInput(parsed.data.code) === '' ? count + 1 : count;
    }, 0);
    if (autoCount === 0) return [];
    return withBusinessTx(this.prisma, (tx) => reserveAutoCodes(tx, autoCount));
  }

}
