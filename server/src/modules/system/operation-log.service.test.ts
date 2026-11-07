import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { LOG_ACTIONS, LOG_MODULES } from '@butler/api-contracts';
import { metrics } from '../../common/metrics/metrics.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { OperationLogService } from './operation-log.service.js';


describe('OperationLogService.log 失败路径', () => {
  const lines: string[] = [];
  const originalError = console.error;

  beforeEach(() => {
    metrics.reset();
    lines.length = 0;

    console.error = ((line?: unknown) => {
      lines.push(String(line));
    }) as typeof console.error;
  });

  afterEach(() => {
    console.error = originalError;
  });

  it('写库失败：不抛、msg 固定、ctx 带明细、指标 +1', async () => {
    const prisma = {
      operationLog: {
        create: async () => {
          throw new Error('db down');
        },
      },
    } as unknown as PrismaService;
    const service = new OperationLogService(prisma);

    await service.log({
      username: 'admin',
      module: LOG_MODULES.PRODUCT,
      action: LOG_ACTIONS.PRODUCT_CREATE,
      targetId: 12n,
      targetDesc: '商品 水杯（P1001）',
    });

    assert.equal(lines.length, 1, '失败必须留一条错误日志');
    const line = JSON.parse(lines[0]!) as {
      level: string;
      msg: string;
      ctx: Record<string, unknown>;
      err: { message: string };
    };
    assert.equal(line.level, 'error');
    assert.equal(line.msg, '操作日志写入失败（审计缺痕）', 'msg 必须固定，否则告警规则匹配不到');
    assert.equal(line.ctx.module, LOG_MODULES.PRODUCT);
    assert.equal(line.ctx.action, LOG_ACTIONS.PRODUCT_CREATE);
    assert.equal(line.ctx.targetId, '12', 'bigint 必须转字符串，否则整行序列化降级、明细丢失');
    assert.equal(line.ctx.targetDesc, '商品 水杯（P1001）');
    assert.equal(line.ctx.username, 'admin');
    assert.equal(line.err.message, 'db down');

    assert.match(
      metrics.render(),
      new RegExp(
        `audit_log_write_failures_total\\{action="${LOG_ACTIONS.PRODUCT_CREATE}",module="${LOG_MODULES.PRODUCT}"\\} 1`,
      ),
      '失败必须进指标：只看日志等于等人发现',
    );
  });

  it('写库成功：不产生错误日志、不涨失败计数', async () => {
    const prisma = {
      operationLog: { create: async () => ({ id: 1n }) },
    } as unknown as PrismaService;
    const service = new OperationLogService(prisma);

    await service.log({ username: 'admin', module: LOG_MODULES.SYSTEM, action: LOG_ACTIONS.USER_UPDATE });

    assert.equal(lines.length, 0);
    assert.ok(!metrics.render().includes('audit_log_write_failures_total'), '成功路径不该出现失败计数');
  });
});
