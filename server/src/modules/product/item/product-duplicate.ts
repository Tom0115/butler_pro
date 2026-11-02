import { PRODUCT_STATUS, foldFullwidth, stripInvisible } from '@butler/api-contracts';
import type { Prisma } from '../../../generated/prisma-client/client.js';

// 建档防重（3.1 / D5）：规范化与两级比对是纯函数；候选集读取（loadDuplicateCandidates）是「哪些商品参与比对」的唯一口径——建档、编辑、导入三处共用。

export function normalizeForDup(s: string | null | undefined): string {
  if (!s) return '';
  // 清洗只有一份：剥不可见 + 全角折半角复用契约，本函数只额外删空白并小写——防重比对不在乎空白
  return foldFullwidth(stripInvisible(s))
    .replace(/\s+/g, '')
    .toLowerCase();
}

export interface DuplicateCandidate {
  id: bigint | number;
  code: string;
  name: string;
  spec: string | null;
  brandName?: string | null;
}

export interface DuplicateCheckOutcome {
  level: 'none' | 'strong' | 'weak';
  items: Array<{
    id: number;
    code: string;
    name: string;
    spec: string | null;
    brandName: string | null;
  }>;
}

// 防重强判定键（导入防重索引用）：名称|规格|品牌 三键规范化拼接
export function dupKeyOf(name: string, spec: string | null, brandName: string | null): string {
  return `${normalizeForDup(name)}|${normalizeForDup(spec ?? '')}|${normalizeForDup(brandName ?? '')}`;
}

// 两级防重判定（3.1）：strong = 名称+规格+品牌全同，weak = 仅同名；candidates 由调用方查询（启用商品），比对口径统一走 normalizeForDup / dupKeyOf
export function findDuplicates(
  candidates: DuplicateCandidate[],
  input: { name: string; spec: string; brandName: string },
): DuplicateCheckOutcome {
  const nName = normalizeForDup(input.name);
  const inputKey = dupKeyOf(input.name, input.spec, input.brandName);

  const strong: typeof candidates = [];
  const weak: typeof candidates = [];
  for (const c of candidates) {
    if (normalizeForDup(c.name) !== nName) continue;
    if (dupKeyOf(c.name, c.spec, c.brandName ?? null) === inputKey) strong.push(c);
    else weak.push(c);
  }

  const level = strong.length ? 'strong' : weak.length ? 'weak' : 'none';
  const hit = strong.length ? strong : weak;
  return {
    level,
    items: hit.map((c) => ({
      id: Number(c.id),
      code: c.code,
      name: c.name,
      spec: c.spec,
      brandName: c.brandName ?? null,
    })),
  };
}

// 候选集读取（唯一一处「谁参与比对」）：启用商品才参与（停用商品可重建同名，REQUIREMENTS 3.1）；事务内传 tx、只读端点传 prisma，同一份实现。
// 刻意不加 take/上限：上限会在高 SKU 下把「疑似重复」判成漏判；拐点是 3 万 SKU（REQUIREMENTS.md），到点再上归一化列 name_key/dup_key + 索引。
export async function loadDuplicateCandidates(
  db: Prisma.TransactionClient,
  excludeId?: number,
): Promise<DuplicateCandidate[]> {
  const rows = await db.product.findMany({
    where: {
      status: PRODUCT_STATUS.ENABLED,
      ...(excludeId != null ? { id: { not: BigInt(excludeId) } } : {}),
    },
    select: { id: true, code: true, name: true, spec: true, brand: { select: { name: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    spec: r.spec,
    brandName: r.brand?.name ?? null,
  }));
}
