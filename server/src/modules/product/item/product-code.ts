import { AUTO_CODE_PREFIX, AUTO_CODE_WATERMARK_PATTERN, codeIssue, ERR, isReservedAutoCode } from '@butler/api-contracts';
import { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { logger } from '../../../common/logger/logger.js';

const COUNTER_SCOPE = 'product';
const AUTO_CODE_SEQ_START = 1000;

type CodeDb = Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>;
type CodeQueryDb = Pick<CodeDb, '$queryRaw'>;

export type ProductCodeOrigin = 'auto' | 'manual';

export function assertCodeShape(code: string, opts: { origin?: ProductCodeOrigin } = {}): void {
  const issue = codeIssue(code);
  if (issue) throw new BizException(ERR.PRODUCT.CODE_INVALID, `编码"${code}"${issue}`);
  if (opts.origin !== 'auto' && isReservedAutoCode(code)) {
    throw new BizException(
      ERR.PRODUCT.CODE_INVALID,
      `编码"${code}"是系统自动编码保留段（P+数字），请换一个`,
    );
  }
}

export async function nextAutoCode(db: CodeQueryDb): Promise<string> {
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`
    INSERT INTO "product_code_counters" ("scope", "seq") VALUES (${COUNTER_SCOPE}, ${AUTO_CODE_SEQ_START + 1})
    ON CONFLICT ("scope") DO UPDATE SET "seq" = "product_code_counters"."seq" + 1
    RETURNING "seq"
  `;
  const seq = rows[0]?.seq;
  if (seq == null) {

    throw new Error(`商品编码计数器未返回序号（scope=${COUNTER_SCOPE}）`);
  }
  return `${AUTO_CODE_PREFIX}${String(seq)}`;
}

// 编码计数器"校准到"商品表实际最大编码"的水平
export async function resyncAutoCodeCounter(db: CodeDb): Promise<void> {
  await db.$executeRaw`
    INSERT INTO "product_code_counters" ("scope", "seq")
    SELECT ${COUNTER_SCOPE}, COALESCE(MAX(substring("code" from 2)::bigint), ${AUTO_CODE_SEQ_START})
      FROM "products"
     WHERE "code" ~* ${AUTO_CODE_WATERMARK_PATTERN}
    ON CONFLICT ("scope") DO UPDATE
       SET "seq" = GREATEST("product_code_counters"."seq", EXCLUDED."seq")
  `;
}

// 批量预留商品编码
export async function reserveAutoCodes(db: CodeDb, count: number): Promise<string[]> {
  if (count <= 0) return [];
  await resyncAutoCodeCounter(db);
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`
    INSERT INTO "product_code_counters" ("scope", "seq")
    VALUES (${COUNTER_SCOPE}, ${AUTO_CODE_SEQ_START + count})
    ON CONFLICT ("scope") DO UPDATE
       SET "seq" = "product_code_counters"."seq" + ${count}
    RETURNING "seq"
  `;
  const end = rows[0]?.seq;
  if (end == null) {
    throw new Error(`商品编码计数器未返回序号（scope=${COUNTER_SCOPE}）`);
  }
  const endSeq = BigInt(end);
  const codes: string[] = [];
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    codes.push(`${AUTO_CODE_PREFIX}${String(endSeq - BigInt(offset))}`);
  }
  return codes;
}

export function isAutoCodeConflict(e: unknown): boolean {
  if (!(e instanceof BizException) || e.bizCode !== ERR.PRODUCT.CODE_EXISTS) return false;
  const field = (e.bizDetails as { uniqueField?: string } | undefined)?.uniqueField;
  if (field === 'code') return true;
  if (field == null) {
    logger.warn('自动编码：唯一冲突未带 uniqueField（约束名未识别），按非编码冲突处理、不重试');
  }
  return false;
}
