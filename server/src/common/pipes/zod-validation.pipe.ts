import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { ERR, validationSummary } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger/index.js';

/**
 * zod 校验管道：schema 即 DTO 类型与校验规则的唯一事实源（backend.md 后端约定）。
 * 校验失败抛 BizException（HTTP 200 + VALIDATION_FAILED + 字段级 details）。
 *
 * message/details 拼装的唯一实现在契约包 `validationSummary`（2026-10-26 下沉）：
 * 前端 zod-error 与本管道消费同一函数，两端输出恒等，字段级消费方不必区分来源。
 *
 * **safeParse 挡不住 refine 内部抛错（2026-10-27 审计补口，实测 zod 4.5.4）**：
 * 坑 104 记录过「`dec()` 裸进 refine 把 VALIDATION_FAILED 炸成 500」，当时把责任
 * 放在 schema 侧（refine 里自己 catch 兜 false）。这个约定是对的，但它只是**规范**，
 * 忘了写就回到 500——而 500 的文案是"系统繁忙"，用户完全看不出自己错在哪。
 * 这里再补一层结构性兜底：整个 safeParse 包在 try/catch 里，任何从校验函数内部
 * 逃出来的异常都转成 VALIDATION_FAILED（并 warn 一条带栈的日志，因为"校验函数抛错"
 * 本身是代码缺陷，必须留痕给开发看，不能静默变成用户错误）。
 * 两者不重复：schema 侧 catch 给出**精确字段**提示，管道兜底保证**不会 500**。
 */
export class ZodValidationPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown, _metadata: ArgumentMetadata): z.infer<T> {
    // safeParse 的返回类型在 zod4 里不能写成 ReturnType<T['safeParse']>（无法赋值），
    // 因此用 zod 自己的 ZodSafeParseResult 标注。
    let result: z.ZodSafeParseResult<z.infer<T>>;
    try {
      result = this.schema.safeParse(value) as z.ZodSafeParseResult<z.infer<T>>;
    } catch (e) {
      // 走到这里说明 schema 的 refine/transform/superRefine 里抛了未捕获异常。
      // 记 warn（不是 error：请求本身没坏，是校验规则写得脆）。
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
