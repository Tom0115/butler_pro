import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';

/**
 * zod 校验管道：schema 即 DTO 类型与校验规则的唯一事实源（backend.md 后端约定）。
 * 校验失败抛 BizException（HTTP 200 + VALIDATION_FAILED + 字段级 details）。
 *
 * **details 截断（2026-10-21 审计）**：数组入参校验失败会逐行报错——3000 行的导入
 * 能产出 6000+ 条 issue，响应体 470KB，既撑爆客户端也把真正要看的第一条埋在噪音里。
 * 故只回传前 MAX_DETAILS 条并用 message 说明"另有 N 处"，前端仍可定位首批错误。
 */
const MAX_DETAILS = 20;

export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown, _metadata: ArgumentMetadata): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const all = result.error.issues.map((issue) => ({
        field: issue.path.join('.') || '(root)',
        message: issue.message,
      }));
      const details = all.slice(0, MAX_DETAILS);
      const omitted = all.length - details.length;
      const head = details.map((d) => `${d.field}: ${d.message}`).join('；');
      throw new BizException(
        ERR.VALIDATION.FAILED,
        (head || '参数校验失败') + (omitted > 0 ? `；另有 ${omitted} 处同类错误未列出` : ''),
        details,
      );
    }
    return result.data;
  }
}
