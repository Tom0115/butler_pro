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
import { CurrentUser } from '../../auth/auth.decorators.js';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { ProductImportValidateService } from './product-import-validate.service.js';
import { ProductImportCommitService } from './product-import-commit.service.js';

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
    @CurrentUser() operator: JwtUserPayload,

  ): Promise<ImportCommitResult> {
    return this.commitService.commit(dto, operator);
  }
}
