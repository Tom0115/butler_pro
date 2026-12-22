import { sanitizeLoginRedirect } from './login-route';

export interface AuthGuardSnapshot {
  readonly token: string | null;
  readonly sessionState: string;
  readonly loggingOut: boolean;
}

export interface AuthNavigationInput {
  readonly isLogin: boolean;
  readonly fullPath: string;
  readonly redirect: unknown;
}

export type AuthGuardDecision =
  | { readonly kind: 'allow' }
  | { readonly kind: 'probe-session' }
  | { readonly kind: 'login'; readonly redirect: string }
  | { readonly kind: 'home' }
  | { readonly kind: 'path'; readonly path: string };

function loginRedirectOrAllow(input: AuthNavigationInput): AuthGuardDecision {
  if (input.isLogin) return { kind: 'allow' };
  return { kind: 'login', redirect: input.fullPath };
}

function shouldProbeSession(snapshot: AuthGuardSnapshot): boolean {
  return snapshot.sessionState !== 'authenticated' && snapshot.sessionState !== 'anonymous';
}

export function decideAuthNavigation(
  snapshot: AuthGuardSnapshot,
  input: AuthNavigationInput,
): AuthGuardDecision {
  if (!snapshot.token) return loginRedirectOrAllow(input);
  if (shouldProbeSession(snapshot)) return { kind: 'probe-session' };
  return decideAuthAfterProbe(snapshot, input, false);
}

export function decideAuthAfterProbe(
  snapshot: AuthGuardSnapshot,
  input: AuthNavigationInput,
  probeFailed: boolean,
): AuthGuardDecision {
  if (probeFailed) return { kind: 'allow' };
  if (!snapshot.token || snapshot.sessionState === 'anonymous') {
    return loginRedirectOrAllow(input);
  }
  if (!input.isLogin) return { kind: 'allow' };
  if (snapshot.loggingOut) return { kind: 'allow' };
  const target = sanitizeLoginRedirect(input.redirect);
  return target === null ? { kind: 'home' } : { kind: 'path', path: target };
}
