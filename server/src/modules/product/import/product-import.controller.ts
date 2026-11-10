import { Body, Controller, Post } from '@nestjs/common';
import {
  ImportValidateRequestSchema,
  type ImportValidateRequest,
  type ImportValidateResult,
} from '@butler/api-contracts';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe.js';
import { ProductImportValidateService } from './product-import-validate.service.js';

@Controller('product/import')
export class ProductImportController {
  constructor(private readonly validateService: ProductImportValidateService) {}

  @Post('validate')
  validate(
    @Body(new ZodValidationPipe(ImportValidateRequestSchema)) dto: ImportValidateRequest,
  ): Promise<ImportValidateResult> {
    return this.validateService.validate(dto);
  }
}
