import { AUTO_CODE_PREFIX, codeIssue, ERR, isReservedAutoCode } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { logger } from '../../../common/logger/index.js';

// 商品编码（5.4）：留空由服务端分配 P + 顺序号（P1001、P10000…，不补零——编码不参与排序）；手填任意字符组合，但 ^P\d+$ 是自动编码保留段（大小写不敏感，判定在契约层 AUTO_CODE_*）。

// 计数器 scope：预留给未来的分段（如多店各一段），当前固定一个
const COUNTER_SCOPE = 'product';

// 取号/自愈要用到的两条最小能力：读库（判定「码是不是真被占了」）+ 执行（抬水位）
type CodeDb = Pick<Prisma.TransactionClient, '$executeRaw' | '$queryRaw'>;

// 自动码在 raw SQL 里的形态（PG POSIX 正则，不用 \d）：与契约 AUTO_CODE_RESERVED_PATTERN 同义，只多一条「序号 ≤18 位」——
// 18 位是 bigint 的安全上界，超出的码不参与水位计算（宁可少算也不让 ::bigint 抛 22P02 把自愈变成 500）。
const AUTO_CODE_PATTERN = `^${AUTO_CODE_PREFIX}[0-9]{1,18}$`;

// 编码形态闸门（唯一实现）：契约层只守"表单/接口入参"这一个入口，导入是逐行构造输入、走不到 zod——命令层再判一次，才能保证"任何入口建出来的编码"过的是同一份规则（禁空白/字符集/至少一个可搜字符/P+数字保留段）。空串不可达：留空由调用方先取号。
// generated=true 时跳过保留段判定：系统自己发的号正是 P+数字，判它等于把自动分配全废掉；保留段规则针对的是"人手填了系统号段"。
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

// 取下一个自动编码（计数器原子取号）：旧实现「现存最大值 + 1」在删掉最大号后会重发同一个码，而单据行的 product_code 是快照——计数器水位只增不退。单条「有则 +1、无则建」由 PG 行锁保证原子、无需重试；必须在业务事务之外调用，否则锁持有到 commit、并发建档被串行化。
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
    // 理论上不可能（RETURNING 恒有行）；显式失败而不是静默产出坏编码
    throw new Error(`商品编码计数器未返回序号（scope=${COUNTER_SCOPE}）`);
  }
  return `${AUTO_CODE_PREFIX}${String(seq)}`;
}

// 计数器水位的自愈（2026-11-03）：水位是「外部状态」，会与 products 里已有的 P 码脱节——计数器表被清、库从旧备份恢复、
// 迁移 baseline 重建，都会让 seq 落后于现存最大 P 码，此后每次自动建档都撞上别人的编码。修法是把水位抬到「现存最大序号」：
// 单条 INSERT ... SELECT ... ON CONFLICT DO UPDATE，GREATEST 保证只增不退，正常路径（水位超前）不改任何值，幂等可重复调用。
// 空表 / 无 P 码时落到起始值 1000，下一个号仍是 P1001（用 COALESCE 而不是 +1，避免自愈本身烧掉一个号）。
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

// 取号 + 写入（唯一实现，手工建档与 Excel 导入共用）：手填号直接写一次；只有系统发号才带「撞号自愈」。
// 自愈的唯一场景是「计数器水位落后于已有 P 码」（见上），自动号撞上已存在的码时把水位抬回后重取一次，
// 因为报「编码已存在」既误导用户（系统发的号，用户无从改）也没有出路。四条限制：
//   ①只重试一次，第二次仍撞就原样抛出（不掩盖真实脏数据）；
//   ②只对系统分配的号（手填撞码是用户的事，重试只会白烧号）——所以手填路径根本不进重试循环；
//   ③只在「确认撞的是编码唯一索引」时重试：P2002 拿不到 target 时会回落成 CODE_EXISTS 且不带 uniqueField，
//     那种情形撞的可能是 dup_key，抬水位解决不了它，只会白烧一个号并把真因掩成「编码已存在」——所以不靠错误码猜，
//     而是回查一次库把「码是不是真被占了」定下来（2026-11-03 审查，见 isCodeTaken）；
//   ④首笔事务已回滚，重跑不产生重复写入，唯一代价是烧掉第一个号（取号在事务外，允许跳号）。
export async function withProductCode<T>(
  db: CodeDb,
  args: { auto: boolean; manualCode?: string | null; write: (code: string) => Promise<T> },
): Promise<T> {
  const manual = args.manualCode ?? null;
  if (!args.auto) {
    // 手填路径：契约已要求带码，走到这里还缺就是调用方写错了——显式失败，别悄悄发一个自动号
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

// 「这个码真被占了吗」——确定性判定，不猜错误码：同一个码（大小写不敏感索引）确实在库里就是撞码；只在错误路径发生一次，正常写入零成本
async function isCodeTaken(db: CodeDb, code: string): Promise<boolean> {
  try {
    const rows = await db.$queryRaw<Array<{ one: number }>>`
      SELECT 1 AS one FROM "products" WHERE lower("code") = lower(${code}) LIMIT 1
    `;
    return rows.length > 0;
  } catch (e) {
    // 空 catch 会把「没判定」伪装成「判定为否」，线上出现「自动号一直建不上」时就看不出是回查本身挂了
    logger.warn(
      `自动编码撞码回查失败（code=${code}），按「非撞码」处理：${e instanceof Error ? e.message : String(e)}`,
    );
    return false;
  }
}

// 撞的是不是「编码」这一条约束：确认过的直接采信；拿不到 target 的那种（uniqueField 缺省）回查一次库
async function isAutoCodeConflict(db: CodeDb, code: string, e: unknown): Promise<boolean> {
  if (!(e instanceof BizException) || e.bizCode !== ERR.PRODUCT.CODE_EXISTS) return false;
  const field = (e.bizDetails as { uniqueField?: string } | undefined)?.uniqueField;
  if (field === 'code') return true;
  if (field != null) return false;
  return isCodeTaken(db, code);
}

