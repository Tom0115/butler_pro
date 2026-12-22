export const LOGIN_ROUTE_NAME = 'Login';
export const LOGIN_PATH = '/login';
export const LOGIN_TITLE = '登录';

export function sanitizeLoginRedirect(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;
  if (!value.startsWith('/')) return null;
  if (value.startsWith('//')) return null;
  if (value.startsWith('/\\')) return null;
  if (value === LOGIN_PATH) return null;
  if (value.startsWith(`${LOGIN_PATH}?`) || value.startsWith(`${LOGIN_PATH}#`)) return null;
  return value;
}
