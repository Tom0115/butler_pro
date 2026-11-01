// 档案名（品牌/单位）共享原语（2026-10-24 品牌域重构收口）：忽略大小写的名查找
// 此前是三处各写一份的 findFirst({ equals, mode: 'insensitive' })——refineNameConflict
// （品牌/单位预检）、brandEnsure（联想随手建）、product-import（导入解析）语义标注
// "同语义"全靠自觉，收敛到本文件后「忽略大小写匹配」只有这一份实现。
// 2026-10-26 快路径改 raw SQL：Prisma 的 mode:'insensitive' 编译成 ILIKE，而 brands/units
// 上的忽略大小写唯一索引是表达式索引 lower(name)（迁移 20261025150000），ILIKE 走不到它，
// 原"DB 快路径"实际每次全表扫、第二段全量兜底又把同一次扫描做第二遍。改写成
// lower(name) = lower($1) 后 EXPLAIN 实测 Index Scan using brands_name_lower_key。
// 兜底段保留：存量脏档名带零宽等不可见字符，lower() 归一不掉，仍需 toCompareKey 比对。
import { Prisma } from '../../../generated/prisma-client/client.js';
import { escapeLikePattern } from '../../../common/utils/like-escape.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { BizException } from '../../../common/exceptions/biz.exception.js';
import { BRAND_STATUS, ERR, UNIT_STATUS, toCompareKey } from '@butler/api-contracts';

// 忽略大小写查到的档案行（brand/unit 同构）
export type MasterDataRow = { id: bigint; name: string; status: string };

// 表名只能拼进 SQL 文本（标识符不可参数化）；model 是封闭联合，取值可控
const MASTER_DATA_TABLE = { brand: 'brands', unit: 'units' } as const;

// 只依赖用到的能力，便于单测注入桩（无需真库）
export type MasterDataDb = Pick<PrismaService, '$queryRaw'> & {
  brand: Pick<PrismaService['brand'], 'findMany'>;
  unit: Pick<PrismaService['unit'], 'findMany'>;
};

// 快路径 SQL（纯构造，可独立单测）：走 lower(name) 表达式唯一索引，显式 LIMIT 1
export function masterDataNameQuery(
  model: 'brand' | 'unit',
  name: string,
  excludeId?: bigint,
): Prisma.Sql {
  return Prisma.sql`
    SELECT id, name, status::text AS status FROM ${Prisma.raw(MASTER_DATA_TABLE[model])}
    WHERE lower(name) = lower(${name})
    ${excludeId != null ? Prisma.sql`AND id <> ${excludeId}` : Prisma.empty}
    LIMIT 1
  `;
}

/** 忽略大小写（含剥不可见字符归一）按名查品牌/单位（DB unique 仅精确匹配，"Chint"/"chint"
 *  能同时插入——预检/ensure/导入解析统一走这里）；excludeId 供编辑时排除自身 */
export async function findMasterDataByName(
  db: MasterDataDb,
  model: 'brand' | 'unit',
  name: string,
  excludeId?: bigint,
): Promise<MasterDataRow | null> {
  const hits = await db.$queryRaw<MasterDataRow[]>(masterDataNameQuery(model, name, excludeId));
  const fast = hits[0];
  if (fast) return fast;
  // 兜底段：全量拉候选按 toCompareKey 归一比对（命中存量脏档名 = 视觉同名行）
  const notSelf = excludeId != null ? { id: { not: excludeId } } : {};
  const select = { id: true, name: true, status: true } as const;
  const rows =
    model === 'brand'
      ? await db.brand.findMany({ where: notSelf, select })
      : await db.unit.findMany({ where: notSelf, select });
  const key = toCompareKey(name);
  return rows.find((r) => toCompareKey(r.name) === key) ?? null;
}

// 档案列表的关键字 where（2026-10-29 单源）：品牌的列表/下拉与单位列表、分类树共用这一份。
// 此前三处各写一遍 `{ name: { contains: keyword, mode: 'insensitive' } }`——同一规则写三份，
// 单位与分类两处漏了 escapeLikePattern，搜 `%` 直接命中全表（品牌那两处做对了，靠自觉保持）。
// 转义必须做：LIKE 的 % / _ 是通配符，用户输入被当模式解释。注意这里**不是**查重路径——
// contains 是中间匹配，用不上 lower(name) 表达式索引（同头注：ILIKE 也走不到），
// 档案量级小、无索引可吃，只需语义正确。
export type ArchiveNameWhere = { name?: { contains: string; mode: 'insensitive' } };

export function archiveKeywordWhere(keyword?: string): ArchiveNameWhere {
  return keyword ? { name: { contains: escapeLikePattern(keyword), mode: 'insensitive' } } : {};
}

// brand/unit 的停用值各取自本域常量（两域同构但单源各自独立，不互引）
const MASTER_DATA_DISABLED = { brand: BRAND_STATUS.DISABLED, unit: UNIT_STATUS.DISABLED };

// 引用到停用档案的统一文案（2026-10-26 单源）：此前品牌停用判定散在 brandEnsure、商品
// 建档/编辑、商品导入三处，文案各不相同（"…后再使用" / "请重新选择" / 无尾句），
// 同一业务事实说三种话。改由本函数产出，改口只需改一处
export function disabledMessage(label: string, name: string): string {
  return `${label}「${name}」已停用，请先在${label}管理中启用后再使用`;
}

// 命名冲突撞到停用档的文案（2026-10-29 分场景）：disabledMessage 回答的是「这条档案为什么不能用」，
// 用在商品建档/导入的引用路径上；而在**新建或改名**时撞到停用档，用户读到「请先启用后再使用」
// 会以为系统让他复用一条他并不认识的档案——更糟的是列表默认隐藏停用（「隐藏停用X」复选框），
// 他按提示去管理页根本看不到那条档，提示直接落空（单位没有合并，也没有第二条出路）。
// 所以撞名只用这一句，它必须同时回答三问：被停用档占用 / 为什么你看不到（那个复选框）/
// 两条出路（启用它就是复用这条，或换名）。引用路径那句保持短句不变：那边用户不在造档案，
// 长句会污染导入的行级反馈，且「取消勾选某个复选框」是界面位置，写进导入结果里会随改版过期。
export function disabledNameConflictMessage(label: string, name: string): string {
  return `${label}「${name}」已存在但处于停用状态：在${label}管理中取消勾选「隐藏停用${label}」即可看到并启用它（启用后就是这条档案），或换一个名称`;
}

// 重名错误的结构化补充（2026-10-29）：文案给人看，details 给程序看——e2e 能断结构而不是正则匹配
// 文案，日志能按 reason 统计真实触发频率（决定要不要做「一键去启用」），前端将来做动作也不必解析中文。
export type ArchiveNameConflictDetails = {
  reason: 'archive_disabled_conflict' | 'archive_name_taken';
  // 撞键后又被并发删除时回查不到，为 null（文案仍是同码通用句）
  existing: { id: number; name: string; status: string } | null;
};

// 重名错误码按域取（2026-10-26）：此前品牌/单位共用 CODE_EXISTS（字面意为"商品编码已存在"），
// 码与文案对不上且前端无法分域处置。分类不并入——它的唯一性作用域是同级兄弟，语义不同。
const MASTER_DATA_EXISTS = { brand: ERR.PRODUCT.BRAND_EXISTS, unit: ERR.PRODUCT.UNIT_EXISTS };

// 重名冲突文案细化（方案 B，2026-10-28）：预检从「写前查」改成「冲突后查」——
// 唯一性交给 DB 唯一索引 + guardDb（规则 B7），正常新建/改名 0 次额外查询；
// 只有真正撞唯一键（guardDb 已把 P2002 翻成同域 EXISTS 业务错 err）时才回查一次，
// 给出「已存在 / 撞到停用可启用」的精确文案。回查命中快路径索引（既然撞了键，库里必有该行），
// 不会走全表兜底，也避免「查时有、写时无」的误报。
// 能删写前兜底的前提：所有写入口名已经 requiredTextField/importColumn（L1 单行）归一，且迁移 12/13 已把存量
// 档名按同口径重跑——规范化后名相等 ⇔ lower(name) 相等，唯一索引即覆盖 toCompareKey 口径。
// 回查结果同时进 details（reason + existing）：撞停用档与撞启用档是两种处置，靠文案区分不可编程。
export async function refineNameConflict(
  db: MasterDataDb,
  model: 'brand' | 'unit',
  label: string,
  name: string,
  err: unknown,
  excludeId?: bigint,
): Promise<never> {
  // 只细化「同域重名」这一种错；其余（notFound/fk/并发/未知）原样上抛
  if (err instanceof BizException && err.bizCode === MASTER_DATA_EXISTS[model]) {
    const dup = await findMasterDataByName(db, model, name, excludeId);
    const disabledDup = dup?.status === MASTER_DATA_DISABLED[model] ? dup : null;
    const details: ArchiveNameConflictDetails = {
      reason: disabledDup ? 'archive_disabled_conflict' : 'archive_name_taken',
      existing: dup ? { id: Number(dup.id), name: dup.name, status: dup.status } : null,
    };
    throw new BizException(
      MASTER_DATA_EXISTS[model],
      disabledDup ? disabledNameConflictMessage(label, disabledDup.name) : `${label}名称已存在`,
      details,
    );
  }
  throw err;
}
