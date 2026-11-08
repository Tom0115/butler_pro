import type { BrandStatus } from '@butler/api-contracts';

/**
 * 品牌编辑的**差量提交**（2026-11-05）：只把真正改过的字段发出去。
 *
 * 为什么必须差量而不是整份表单重发：乐观锁只能证明「我读到的这版之后没人改」。
 * 一旦冲突后「只换新令牌、内容照旧整份重发」，那份内容里还含着**别人刚改过的字段的旧值**，
 * 换完令牌再存就是合法覆盖——服务端放行、审计也看不出丢了什么（backend.md §12.1）。
 *
 * 语义与契约三层对齐：
 * - name：undefined = 不改名（契约里 name 已 optional）；空白串归一后与基线相同即视为未改
 * - remark：undefined = 不改动，null = 清空（表单里的空串归一成 null）
 * - status：undefined = 不改动（新建路径不带 status）
 */
export interface BrandBaseline {
  readonly name: string;
  readonly remark: string | null;
  readonly status: BrandStatus;
}

/** 表单上的原样输入（未 trim） */
export interface BrandFormValues {
  readonly name: string;
  readonly remark: string;
  readonly status: BrandStatus;
}

export interface BrandPatch {
  name?: string;
  remark?: string | null;
  status?: BrandStatus;
}

/** 把「基线 + 当前表单」折成最小改动集；changed=false 表示没有任何要写的东西 */
export function buildBrandPatch(
  baseline: BrandBaseline,
  form: BrandFormValues,
): { patch: BrandPatch; changed: boolean } {
  const patch: BrandPatch = {};

  const name = form.name.trim();
  if (name !== baseline.name) patch.name = name;

  // 空串 = 清空备注：契约里 null 才是清空，undefined 是「不改动」
  const remark = form.remark.trim();
  const nextRemark = remark === '' ? null : remark;
  if (nextRemark !== baseline.remark) patch.remark = nextRemark;

  if (form.status !== baseline.status) patch.status = form.status;

  return { patch, changed: Object.keys(patch).length > 0 };
}
