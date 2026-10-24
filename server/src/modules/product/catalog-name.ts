// 档案名（品牌/单位）共享原语（2026-10-24 品牌域重构收口）：忽略大小写的名查找
// 此前是三处各写一份的 findFirst({ equals, mode: 'insensitive' })——assertNameAvailable
// （品牌/单位预检）、brandEnsure（联想随手建）、product-import（导入解析）语义标注
// "同语义"全靠自觉，收敛到本文件后「忽略大小写匹配」只有这一份实现。
import type { PrismaService } from '../prisma/prisma.service.js';
import { BizException } from '../../common/exceptions/biz.exception.js';
import { BRAND_STATUS, ERR, UNIT_STATUS } from '@butler/api-contracts';

/** 忽略大小写查到的档案行（brand/unit 同构） */
export type CatalogRow = { id: bigint; name: string; status: string };

/** 忽略大小写按名查品牌/单位（DB unique 仅精确匹配，"Chint"/"chint" 能同时插入——
 *  预检/ensure/导入解析统一走这里）；excludeId 供编辑时排除自身 */
export async function findCatalogByName(
  prisma: PrismaService,
  model: 'brand' | 'unit',
  name: string,
  excludeId?: bigint,
): Promise<CatalogRow | null> {
  const where = {
    name: { equals: name, mode: 'insensitive' as const },
    ...(excludeId != null ? { id: { not: excludeId } } : {}),
  };
  return model === 'brand'
    ? prisma.brand.findFirst({ where, select: { id: true, name: true, status: true } })
    : prisma.unit.findFirst({ where, select: { id: true, name: true, status: true } });
}

// brand/unit 的停用值各取自本域常量（两域同构但单源各自独立，不互引）
const CATALOG_DISABLED = { brand: BRAND_STATUS.DISABLED, unit: UNIT_STATUS.DISABLED };

// 忽略大小写的重名快路径预检（正确性兜底仍是 guardDb + 唯一索引，规则 B7）。
// 撞到停用项给可行动文案——随手建入口看不到被过滤的停用项，报"已存在"会令人困惑
export async function assertNameAvailable(
  prisma: PrismaService,
  model: 'brand' | 'unit',
  label: string,
  name: string,
  excludeId?: bigint,
): Promise<void> {
  const dup = await findCatalogByName(prisma, model, name, excludeId);
  if (dup) {
    throw new BizException(
      ERR.PRODUCT.CODE_EXISTS,
      dup.status === CATALOG_DISABLED[model]
        ? `${label}「${dup.name}」已停用，请先在${label}管理中启用后再使用`
        : `${label}名称已存在`,
    );
  }
}
