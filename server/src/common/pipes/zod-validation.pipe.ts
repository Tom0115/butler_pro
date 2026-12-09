import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { ERR, validationSummary } from '@butler/api-contracts';
import type { FieldError } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger/logger.js';

export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown, _metadata: ArgumentMetadata): z.infer<T> {
    let result: z.ZodSafeParseResult<z.infer<T>>;
    try {
      result = this.schema.safeParse(value);
    } catch (e) {
      logger.warn('校验管道内部异常，按校验失败兜底（refine 抛错或 async refine 误入同步管道，请修正该 schema）', {
        err: e,
        schemaType: this.schema?.constructor?.name ?? 'unknown',
      });
      this.fail('提交的数据无法校验，请检查后重试', [
        { field: '(root)', message: '校验规则执行失败' },
      ]);
    }
    if (!result.success) {
      const summary = validationSummary(result.error);
      this.fail(summary.message, summary.details);
    }
    return result.data;
  }

  private fail(message: string, details: FieldError[]): never {
    throw new BizException(ERR.VALIDATION.FAILED, message, details);
  }
}
