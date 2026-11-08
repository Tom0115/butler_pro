import type { PurchaseStatus, SalesOrderStatus } from '@butler/api-contracts';

/**
 * 状态 → naive NTag 色调的单一来源（2026-10-23 收口）。
 *
 * 为什么放 client/utils 而不是 api-contracts：色调是**纯前端观感**，不上 wire，
 * 也不跨端消费（服务端只认 status 字面量与中文名 NAMES）。跨端常量仍归契约包。
 */

/** naive NTag / NButton 的 type 取值（超集，取值受控） */
export type StatusTone = 'default' | 'error' | 'success' | 'warning' | 'info' | 'primary';

export const SALES_STATUS_COLOR: Record<SalesOrderStatus, StatusTone> = {
  pending: 'warning',
  completed: 'success',
  cancelled: 'default',
};

export const PURCHASE_STATUS_COLOR: Record<PurchaseStatus, StatusTone> = {
  completed: 'success',
  cancelled: 'default',
};

/**
 * 列渲染用：状态值 → { type, text }。空值（行数据缺字段）降级为灰 + 空文案，
 * 与收口前四处 `v != null ? … : 'default'` 语义一致。
 */
export function statusTag<S extends string>(
  value: S | null | undefined,
  colors: Record<S, StatusTone>,
  names: Record<S, string>,
): { type: StatusTone; text: string } {
  return {
    type: value != null ? colors[value] : 'default',
    text: value != null ? names[value] : '',
  };
}
