import { AUTO_CODE_PREFIX, codeIssue, ERR, isReservedAutoCode } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { logger } from '../../../common/logger/index.js';




const COUNTER_SCOPE = 'product';


type CodeDb = Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>;



const AUTO_CODE_PATTERN = `^${AUTO_CODE_PREFIX}[0-9]{1,18}$`;



export function assertCodeShape(code: string, opts: { generated?: boolean } = {}): void {
  const issue = codeIssue(code);
  if (issue) throw new BizException(ERR.PRODUCT.CODE_INVALID, `编码"${code}"${issue}`);
  if (opts.generated !== true && isReservedAutoCode(code)) {
    throw new BizException(
      ERR.PRODUCT.CODE_INVALID,
      `编码"${code}"是系统自动编码保留段（P+数字），请换一个`,
    );
  }
}


export async function nextAutoCode(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
): Promise<string> {
  const rows = await db.$queryRaw<Array<{ seq: bigint }>>`
    INSERT INTO "product_code_counters" ("scope", "seq") VALUES (${COUNTER_SCOPE}, 1001)
    ON CONFLICT ("scope") DO UPDATE SET "seq" = "product_code_counters"."seq" + 1
    RETURNING "seq"
  `;
  const seq = rows[0]?.seq;
  if (seq == null) {

    throw new Error(`商品编码计数器未返回序号（scope=${COUNTER_SCOPE}）`);
  }
  return `${AUTO_CODE_PREFIX}${String(seq)}`;
}





export async function resyncAutoCodeCounter(db: CodeDb): Promise<void> {
  await db.$executeRaw`
    INSERT INTO "product_code_counters" ("scope", "seq")
    SELECT ${COUNTER_SCOPE}, COALESCE(MAX(substring("code" from 2)::bigint), 1000)
      FROM "products"
     WHERE "code" ~* ${AUTO_CODE_PATTERN}
    ON CONFLICT ("scope") DO UPDATE
       SET "seq" = GREATEST("product_code_counters"."seq", EXCLUDED."seq")
  `;
}










export async function withProductCode<T>(
  db: CodeDb,
  args: { auto: boolean; manualCode?: string | null; write: (code: string) => Promise<T> },
): Promise<T> {
  const manual = args.manualCode ?? null;
  if (!args.auto) {

    if (manual == null) throw new BizException(ERR.PRODUCT.CODE_INVALID, '编码不能为空');
    return args.write(manual);
  }
  for (let attempt = 0; ; attempt += 1) {
    const code = await nextAutoCode(db);
    try {
      return await args.write(code);
    } catch (e) {
      const drift = attempt === 0 && (await isAutoCodeConflict(db, code, e));
      if (!drift) throw e;
      await resyncAutoCodeCounter(db);
    }
  }
}


async function isCodeTaken(db: CodeDb, code: string): Promise<boolean> {
  try {
    const rows = await db.$queryRaw<Array<{ one: number }>>`
      SELECT 1 AS one FROM "products" WHERE lower("code") = lower(${code}) LIMIT 1
    `;
    return rows.length > 0;
  } catch (e) {

    logger.warn(
      `自动编码撞码回查失败（code=${code}），按「非撞码」处理：${e instanceof Error ? e.message : String(e)}`,
    );
    return false;
  }
}


async function isAutoCodeConflict(db: CodeDb, code: string, e: unknown): Promise<boolean> {
  if (!(e instanceof BizException) || e.bizCode !== ERR.PRODUCT.CODE_EXISTS) return false;
  const field = (e.bizDetails as { uniqueField?: string } | undefined)?.uniqueField;
  if (field === 'code') return true;
  if (field != null) return false;
  return isCodeTaken(db, code);
}

