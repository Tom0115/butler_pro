// 档案名（品牌/单位）共享原语：忽略大小写的名查找此前三处各写一份，收敛后只有这一份实现；快路径必须用 lower(name) = lower($1) 才吃得到表达式唯一索引（ILIKE 走不到，会全表扫两遍）；兜底段保留 toCompareKey，因为存量脏档名带零宽等不可见字符。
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

// 忽略大小写（含剥不可见字符归一）按名查品牌/单位：DB 唯一索引只精确匹配，Chint / chint 能同时插入，预检 / ensure / 导入解析统一走这里；excludeId 供编辑时排除自身。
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

// 档案列表关键字 where（单源）：品牌列表/下拉、单位列表、分类树共用；转义必须做（% / _ 是通配符）；这不是查重路径——contains 是中间匹配，用不上 lower(name) 索引，档案量级小只需语义正确。
export type ArchiveNameWhere = { name?: { contains: string; mode: 'insensitive' } };

export function archiveKeywordWhere(keyword?: string): ArchiveNameWhere {
  return keyword ? { name: { contains: escapeLikePattern(keyword), mode: 'insensitive' } } : {};
}

// brand/unit 的停用值各取自本域常量（两域同构但单源各自独立，不互引）
const MASTER_DATA_DISABLED = { brand: BRAND_STATUS.DISABLED, unit: UNIT_STATUS.DISABLED };

// 引用到停用档案的统一文案（单源）：此前散在三处、三种说法，同一业务事实说三种话；改口只需改一处。
export function disabledMessage(label: string, name: string): string {
  return `${label}「${name}」已停用，请先在${label}管理中启用后再使用`;
}

// 新建/改名撞到停用档的专用文案：必须同时回答「被停用档占用 / 为什么列表里看不到（隐藏停用复选框）/ 两条出路（启用它就是复用，或换名）」；引用路径仍用短句 disabledMessage，长句会污染导入的行级反馈
export function disabledNameConflictMessage(label: string, name: string): string {
  return `${label}「${name}」已存在但处于停用状态：在${label}管理中取消勾选「隐藏停用${label}」即可看到并启用它（启用后就是这条档案），或换一个名称`;
}

// 重名错误的结构化补充：文案给人看、details 给程序看（e2e 断结构不断文案、日志按 reason 统计触发频率、前端将来做动作不必解析中文）
export type ArchiveNameConflictDetails = {
  reason: 'archive_disabled_conflict' | 'archive_name_taken';
  // 撞键后又被并发删除时回查不到，为 null（文案仍是同码通用句）
  existing: { id: number; name: string; status: string } | null;
};

// 重名错误码按域取（brand/unit 各用本域 EXISTS）：旧共用 CODE_EXISTS 字面是「商品编码已存在」且前端无法分域处置；分类不并入，其唯一性作用域是同级兄弟
const MASTER_DATA_EXISTS = { brand: ERR.PRODUCT.BRAND_EXISTS, unit: ERR.PRODUCT.UNIT_EXISTS };

// 重名冲突文案走「冲突后回查」（方案 B）：唯一性交给 DB 唯一索引 + guardDb，正常新建/改名 0 次额外查询，只有真撞键（P2002 已翻成同域 EXISTS 错）才回查一次，给出「已存在 / 撞到停用可启用」并写进 details（reason + existing，两种处置靠文案区分不可编程）；可删写前兜底的前提是所有写入口名已 L1 归一且迁移 12/13 重跑过存量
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
