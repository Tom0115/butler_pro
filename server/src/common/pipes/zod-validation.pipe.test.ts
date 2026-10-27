import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { ERR } from '@butler/api-contracts';
import { ZodValidationPipe } from './zod-validation.pipe.js';
import { BizException } from '../exceptions/biz.exception.js';

/**
 * zod 校验管道单测（2026-10-27 审计补口）。
 *
 * 为什么需要：这个管道是**每个业务端点的第一道闸**。它若静默放行脏数据，
 * 错误会到服务层才炸成 500（坑 117 的原话：「契约单测全绿 ≠ 契约接上了线」——
 * 删掉 @Body() 上的管道照样编译过测）。HTTP 层的接线由 probe:validation 守，
 * 这里守管道自身的语义：
 * 1. 成功：返回**解析后**的数据（默认值/类型转换/裁剪生效）
 * 2. 失败：抛 BizException（HTTP 200 + VALIDATION_FAILED），带字段级 details
 * 3. message 与 details 来自契约包 validationSummary（前后端同源，不许在这里另拼）
 * 4. 管道本身绝不抛非 BizException（否则会落到 500）
 */
describe('ZodValidationPipe', () => {
  const schema = z.object({
    page: z.number().int().min(1),
    pageSize: z.number().int().max(100).default(20),
  });
  const pipe = new ZodValidationPipe(schema);

  it('校验通过时返回解析后的数据（默认值生效）', () => {
    const out = pipe.transform({ page: 1 }, { type: 'body' });
    assert.deepEqual(out, { page: 1, pageSize: 20 });
  });

  it('校验失败抛 BizException，不是 500', () => {
    assert.throws(
      () => pipe.transform({ page: 0 }, { type: 'body' }),
      (err: unknown) => {
        // 必须是 BizException（HTTP 200 + 业务码），否则前端拿不到字段级提示
        assert.ok(err instanceof BizException);
        assert.equal(err.bizCode, ERR.VALIDATION.FAILED);
        return true;
      },
    );
  });

  it('失败响应带字段级 details（前端表单可定位到具体字段）', () => {
    try {
      pipe.transform({ page: 0, pageSize: 999 }, { type: 'body' });
      assert.fail('应当抛出异常');
    } catch (err) {
      assert.ok(err instanceof BizException);
      assert.ok(typeof err.bizMessage === 'string' && err.bizMessage.length > 0);
      assert.ok(Array.isArray(err.bizDetails), 'details 必须是数组');
      const fields = (err.bizDetails as Array<{ field: string }>).map((d) => d.field);
      assert.ok(fields.includes('page'), `details 应包含 page，实际 ${JSON.stringify(fields)}`);
      assert.ok(fields.includes('pageSize'), `details 应包含 pageSize，实际 ${JSON.stringify(fields)}`);
    }
  });

  it('非对象入参（null/字符串）也走 BizException 而不是 TypeError', () => {
    for (const bad of [null, 'x', 123]) {
      assert.throws(
        () => pipe.transform(bad, { type: 'body' }),
        (err: unknown) => err instanceof BizException,
        `入参 ${JSON.stringify(bad)} 应抛 BizException`,
      );
    }
  });

  it('refine 抛错不会冒成 500（坑 104 的结构性兜底）', () => {
    // 实测 zod 4.5.4：safeParse **不**吞 refine/superRefine 内部抛出的异常，
    // 会原样向外传播（栈落在 schemas.cjs 的 runChecks）。若不兜，这条路径就是 500，
    // 用户看到"系统繁忙"却不知道是哪个字段错。管道现在把任何逃逸异常转成
    // VALIDATION_FAILED，并 warn 一条带栈日志（那是代码缺陷，必须让开发看见）。
    const risky = z.object({
      v: z.string().refine(() => {
        throw new Error('内部判定抛错');
      }),
    });
    assert.throws(
      () => new ZodValidationPipe(risky).transform({ v: 'x' }, { type: 'body' }),
      (err: unknown) => {
        assert.ok(err instanceof BizException, '必须是 BizException 而不是原始 Error');
        assert.equal(err.bizCode, ERR.VALIDATION.FAILED);
        return true;
      },
    );
  });
});
