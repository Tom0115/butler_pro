import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { ERR } from '@butler/api-contracts';
import { ZodValidationPipe } from './zod-validation.pipe.js';
import { BizException } from '../exceptions/biz.exception.js';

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

  it('async refine 误入同步管道同样兜成 BizException（zod 4.5.4 safeParse 同步抛错而非返回 Promise，无逃逸路径）', () => {
    const asyncSchema = z.object({
      v: z.string().refine(async () => true),
    });
    assert.throws(
      () => asyncSchema.safeParse({ v: 'x' }),
      (err: unknown) =>
        err instanceof Error && err.message.includes('Encountered Promise during synchronous parse'),
      '前置事实：safeParse 对 async refine 是同步抛错而不是返回 Promise，zod 行为变更时本用例先行失败',
    );
    assert.throws(
      () => new ZodValidationPipe(asyncSchema).transform({ v: 'x' }, { type: 'body' }),
      (err: unknown) => {
        assert.ok(err instanceof BizException, '必须被管道 catch 兜成 BizException 而不是 $ZodAsyncError 冒 500');
        assert.equal(err.bizCode, ERR.VALIDATION.FAILED);
        return true;
      },
    );
  });
});
