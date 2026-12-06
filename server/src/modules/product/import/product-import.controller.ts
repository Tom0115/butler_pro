import { Body, Controller, Post } from '@nestjs/common';
import {
  ImportCommitRequestSchema,
  ImportValidateRequestSchema,
  type ImportCommitRequest,
  type ImportCommitResult,
  type ImportValidateRequest,
  type ImportValidateResult,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import { CurrentUser } from '../../../common/security/auth-context.js';
import type { AuthUser } from '../../../common/security/auth-context.js';
import { ProductImportCommitService } from './product-import-commit.service.js';
import { ProductImportValidateService } from './product-import-validate.service.js';

@Controller('product/import')
export class ProductImportController {
  constructor(
    private readonly validateService: ProductImportValidateService,
    private readonly commitService: ProductImportCommitService,
  ) {}

  @Post('validate')
  validate(
    @Body(new ZodValidationPipe(ImportValidateRequestSchema)) dto: ImportValidateRequest,
  ): Promise<ImportValidateResult> {
    return this.validateService.validate(dto);
  }

  @Post('commit')
  commit(
    @Body(new ZodValidationPipe(ImportCommitRequestSchema)) dto: ImportCommitRequest,
    @CurrentUser() operator: AuthUser,
  ): Promise<ImportCommitResult> {
    return this.commitService.commit(dto, operator);
  }
}
