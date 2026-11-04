import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BRAND_STATUS } from '@butler/api-contracts';
import type { JwtUserPayload } from '../../auth/auth.decorators.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { OperationLogService } from '../../system/operation-log.service.js';
import { MasterDataBrandService } from './master-data-brand.service.js';
import { runWithIdempotency } from '../../../common/idempotency/idempotency.complete.js';

/**
 * 品牌域「写命令九段」的单测（2026-11-04，P3 试点）。
 *
 * 只有一条不变量，但它就是这次改造的目的：
 * **幂等回填与审计必须发生在业务事务内**（同一 commit），
 * 不能等事务提交完再由拦截器补写——那个窗口里进程被杀，重试就会再建一条。
 * 所以判据不是「updateMany 被调用过」，而是「被调用时事务还没提交」。
 */

const operator = { sub: '1', username: 'admin' } as JwtUserPayload;
const IP = '127.0.0.1';
const SLOT = { scope: 'POST /api/product/brand/update u1', key: 'k-1', requestHash: 'hash-a' };

type Track = {
  /** 回填发生时事务是否还没提交 */
  duringTx: boolean;
  committed: boolean;
  /** 回填的条件与响应体 */
  args?: { where: Record<string, unknown>; data: Record<string, unknown> };
  /** 审计是否拿到 tx（同事务） */
  auditTx: boolean;
};

const ROW = {
  id: 1n,
  name: '正泰电工',
  status: BRAND_STATUS.ENABLED as string,
  remark: null as string | null,
  createdAt: new Date('2026-11-04T02:00:00Z'),
  version: 4,
};

function serviceFor(track: Track) {
  const brand = {
    create: async () => ROW,
    findUnique: async () => ({
      name: '正泰',
      status: BRAND_STATUS.ENABLED,
      remark: null,
      version: 3,
    }),
    updateManyAndReturn: async () => [ROW],
  };
  const base: Record<string, unknown> = { brand, $queryRaw: async () => [] };
  base.$transaction = async (fn: (tx: unknown) => Promise<unknown>) => {
    const tx = {
      brand,
      $queryRaw: base.$queryRaw,
      idempotencyKey: {
        updateMany: async (args: Track['args']) => {
          track.duringTx = !track.committed;
          track.args = args;
          return { count: 1 };
        },
      },
    };
    try {
      return await fn(tx);
    } finally {
      track.committed = true;
    }
  };
  const opLog = {
    log: async (_entry: unknown, opts?: { tx?: unknown }) => {
      if (opts?.tx) track.auditTx = true;
    },
  };
  return new MasterDataBrandService(
    base as unknown as PrismaService,
    opLog as unknown as OperationLogService,
  );
}

function freshTrack(): Track {
  return { duringTx: false, committed: false, auditTx: false };
}

describe('品牌写命令：回填与审计同事务', () => {
  it('create：审计与 completed 回填都在事务提交前完成', async () => {
    const track = freshTrack();
    const service = serviceFor(track);
    const dto = await runWithIdempotency(SLOT, () =>
      service.create({ name: '正泰电工' }, operator, IP),
    );
    assert.equal(track.duringTx, true, '回填必须在事务内（提交后再写就回到原来的双写窗口）');
    assert.equal(track.auditTx, true, '审计必须拿到 tx');
    assert.deepEqual(track.args?.where, {
      scope: SLOT.scope,
      key: SLOT.key,
      status: 'pending',
      requestHash: SLOT.requestHash,
    });
    // 回放数据必须与响应同形：信封 + 品牌 dto
    const stored = JSON.parse(String(track.args?.data.response)) as {
      code: string;
      data: { id: number; name: string; version: number };
    };
    assert.equal(stored.code, 'OK');
    assert.deepEqual(
      { id: stored.data.id, name: stored.data.name, version: stored.data.version },
      { id: dto.id, name: dto.name, version: dto.version },
    );
  });

  it('update：CAS 仍带 version，回填在同一事务内', async () => {
    const track = freshTrack();
    const service = serviceFor(track);
    const dto = await runWithIdempotency(SLOT, () =>
      service.update({ id: 1, name: '正泰电工', version: 3 }, operator, IP),
    );
    assert.equal(track.duringTx, true);
    assert.equal(track.auditTx, true);
    assert.equal(dto.version, 4);
  });

  it('没有幂等上下文（单测直调 / 非幂等端点）→ 完全不碰幂等表', async () => {
    const track = freshTrack();
    const service = serviceFor(track);
    await service.create({ name: '正泰电工' }, operator, IP);
    assert.equal(track.args, undefined, '无上下文必须 no-op，而不是写一条 scope 为空的记录');
  });
});
