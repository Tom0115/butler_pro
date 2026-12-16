export const NAV_ACTION_IDS = [
  'product-create',
  'brand-create',
  'customer-create',
  'sale-create',
  'user-create',
] as const;

export type NavActionId = (typeof NAV_ACTION_IDS)[number];

export type NavActionHandler = () => void;

export type NavActionHandlers = Record<NavActionId, NavActionHandler>;

export function isNavActionId(value: unknown): value is NavActionId {
  return typeof value === 'string' && (NAV_ACTION_IDS as readonly string[]).includes(value);
}

export function runNavAction(handlers: NavActionHandlers, actionId: NavActionId): void {
  const handler = handlers[actionId];
  if (typeof handler !== 'function') throw new Error(`[nav-actions] 未注册动作: ${actionId}`);
  const result: unknown = handler();
  if (result != null && typeof (result as PromiseLike<unknown>).then === 'function') {
    void Promise.resolve(result).catch(() => undefined);
    throw new Error(`[nav-actions] 动作 handler 必须同步: ${actionId}`);
  }
}
