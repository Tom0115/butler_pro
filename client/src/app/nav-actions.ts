export const NAV_ACTION_IDS = [
  'product-create',
  'brand-create',
  'customer-create',
  'sale-create',
  'user-create',
] as const;

export type NavActionId = (typeof NAV_ACTION_IDS)[number];

export type NavActionHandlers = Record<NavActionId, () => void>;

export function runNavAction(handlers: NavActionHandlers, actionId: NavActionId): void {
  const handler = handlers[actionId];
  if (!handler) throw new Error(`[nav-actions] 未注册动作: ${actionId}`);
  handler();
}
