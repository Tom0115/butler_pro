import { Injectable } from '@nestjs/common';
import {
  IMPORT_DUPLICATE_POLICY,
  type ImportRowValidationDto,
  type ImportValidateRequest,
  type ImportValidateResult,
} from '@butler/api-contracts';
import { PrismaService } from '../../../common/prisma/prisma.service.js';
import { formatDateTime } from '../../../common/utils/date.js';
import { analyzeImportRows, type ImportAnalysisRow } from './product-import-analysis.js';

function toImportRowValidation(row: ImportAnalysisRow): ImportRowValidationDto {
  return {
    row: row.row,
    status: row.status,
    issues: row.issues,
    preview: row.preview,
  };
}

@Injectable()
export class ProductImportValidateService {
  constructor(private readonly prisma: PrismaService) {}

  async validate(dto: ImportValidateRequest): Promise<ImportValidateResult> {
    const policy = dto.options?.duplicatePolicy ?? IMPORT_DUPLICATE_POLICY.ERROR;
    const analysis = await analyzeImportRows(this.prisma, dto.rows, policy);
    const rows = analysis.rows
      .map(toImportRowValidation)
      .sort((left, right) => left.row - right.row);
    return {
      rows,
      missing: analysis.missing,
      summary: analysis.summary,
      validatedAt: formatDateTime(new Date()),
    };
  }
}
