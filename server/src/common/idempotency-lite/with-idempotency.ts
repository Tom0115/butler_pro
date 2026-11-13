import type { Prisma, PrismaClient } from '../../generated/prisma-client/client.js';
import { ERR } from '@butler/api-contracts';
import { BizException } from '../exceptions/biz.exception.js';
import { logger } from '../logger/index.js';
import { isUniqueViolation } from '../prisma/prisma-codes.js';
import { applyStatementBudget, businessTxOptions } from '../db/statement-budget.js';
import { runWithConcurrencyRetry } from '../db/tx-retry.js';

export interface IdempotencyContext {
  userId: bigint;
  scope: string;
  key: string;
  requestHash: string;
}

export interface IdempotentWorkResult<T> {
  response: T;
  httpStatus?: number;
}

export async function withIdempotency<T, P = undefined>(
  prisma: PrismaClient,
  ctx: IdempotencyContext,
  work: (tx: Prisma.TransactionClient, prepared: P) => Promise<IdempotentWorkResult<T>>,
  prepare?: () => Promise<P>,
): Promise<T> {
  const { userId, scope, key, requestHash } = ctx;
  const tag = `[idempotency:${scope}]`;

  const existing = await prisma.idempotencyKey.findUnique({
    where: { userId_scope_key: { userId, scope, key } },
  });
  if (existing) {
    if (existing.requestHash === requestHash) {
      logger.info(`${tag} replay-hit key=${key}`);
      return existing.responseJson as unknown as T;
    }
    logger.warn(`${tag} hash-conflict key=${key}`);
    throw new BizException(
      ERR.SYSTEM.IDEMPOTENCY_KEY_REUSED,
      '同一幂等键提交了不同内容，请重新发起',
    );
  }

  const prepared = prepare ? await prepare() : (undefined as P);

  try {
    const response = await runWithConcurrencyRetry(() =>
      prisma.$transaction(async (tx) => {
        await applyStatementBudget(tx);
        const result = await work(tx, prepared);
        await tx.idempotencyKey.create({
          data: {
            userId,
            scope,
            key,
            requestHash,
            responseJson: result.response as unknown as Prisma.InputJsonValue,
            httpStatus: result.httpStatus ?? 200,
          },
        });
        return result.response;
      }, businessTxOptions()),
    );
    logger.info(`${tag} first-run key=${key}`);
    return response;
  } catch (e) {
    if (isUniqueViolation(e)) {
      const row = await prisma.idempotencyKey.findUnique({
        where: { userId_scope_key: { userId, scope, key } },
      });
      if (row) {
        if (row.requestHash === requestHash) {
          logger.info(`${tag} p2002-reread key=${key}`);
          return row.responseJson as unknown as T;
        }
        logger.warn(`${tag} hash-conflict-p2002 key=${key}`);
        throw new BizException(
          ERR.SYSTEM.IDEMPOTENCY_KEY_REUSED,
          '同一幂等键提交了不同内容，请重新发起',
        );
      }
    }
    throw e;
  }
}
