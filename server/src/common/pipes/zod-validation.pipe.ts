import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { ERR, validationSummary } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger/index.js';


export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown, _metadata: ArgumentMetadata): z.infer<T> {

    let result: z.ZodSafeParseResult<z.infer<T>>;
    try {
      result = this.schema.safeParse(value) as z.ZodSafeParseResult<z.infer<T>>;
    } catch (e) {

      logger.warn('校验规则内部抛出异常，已按校验失败处理（请修正该 schema 的 refine）', {
        err: e,
        schemaType: this.schema.constructor?.name ?? 'unknown',
      });
      throw new BizException(ERR.VALIDATION.FAILED, '提交的数据无法校验，请检查后重试', [
        { field: '(root)', message: '校验规则执行失败' },
      ]);
    }
    if (!result.success) {
      const summary = validationSummary(result.error);
      throw new BizException(ERR.VALIDATION.FAILED, summary.message, summary.details);
    }
    return result.data;
  }
}
