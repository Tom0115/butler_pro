import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import {
  UserInfoDtoSchema,
  type ChangePasswordDto,
  type LoginRequest,
  type LoginResult,
  type UserInfoDto,
} from '@butler/api-contracts';
import { authApi } from '@/api/auth';
import type { RequestOptions } from '@/api/endpoint';
import { isApiError, isUnauthorizedError } from '@/api/error';

export const AUTH_STORAGE_KEY = 'butler-auth';

export type SessionState = 'idle' | 'checking' | 'authenticated' | 'anonymous' | 'failed';

interface PersistedAuth {
  token: string;
  user: UserInfoDto;
}

function storageAvailable(): boolean {
  return typeof localStorage !== 'undefined';
}

function readPersistedAuth(): PersistedAuth | null {
  if (!storageAvailable()) return null;
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.token !== 'string' || record.token.length === 0) return null;
    const user = UserInfoDtoSchema.safeParse(record.user);
    if (!user.success) return null;
    return { token: record.token, user: user.data };
  } catch {
    return null;
  }
}

function writePersistedAuth(value: PersistedAuth | null): void {
  if (!storageAvailable()) return;
  try {
    if (!value) localStorage.removeItem(AUTH_STORAGE_KEY);
    else localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(value));
  } catch {
    return;
  }
}

export const useAuthStore = defineStore('butler-auth', () => {
  const persisted = readPersistedAuth();
  const token = ref<string | null>(persisted?.token ?? null);
  const user = ref<UserInfoDto | null>(persisted?.user ?? null);
  const sessionState = ref<SessionState>(persisted ? 'idle' : 'anonymous');
  const loggingOut = ref(false);
  let pending: Promise<void> | null = null;

  const authenticated = computed(() => token.value !== null);

  function setAuth(nextToken: string, nextUser: UserInfoDto): void {
    token.value = nextToken;
    user.value = nextUser;
    sessionState.value = 'authenticated';
    writePersistedAuth({ token: nextToken, user: nextUser });
  }

  function setUser(nextUser: UserInfoDto): void {
    user.value = nextUser;
    if (token.value) writePersistedAuth({ token: token.value, user: nextUser });
  }

  async function login(credentials: LoginRequest, options?: RequestOptions): Promise<LoginResult> {
    const result = await authApi.login(credentials, options);
    setAuth(result.token, result.user);
    return result;
  }

  async function changePassword(
    dto: ChangePasswordDto,
    options?: RequestOptions,
  ): Promise<{ success: true; token: string; user: UserInfoDto }> {
    const result = await authApi.changePassword(dto, options);
    setAuth(result.token, result.user);
    return result;
  }

  function setLoggingOut(value: boolean): void {
    loggingOut.value = value;
  }

  function clear(): void {
    token.value = null;
    user.value = null;
    sessionState.value = 'anonymous';
    loggingOut.value = false;
    pending = null;
    writePersistedAuth(null);
  }

  function ensureSession(): Promise<void> {
    if (sessionState.value === 'authenticated' || sessionState.value === 'anonymous') {
      return Promise.resolve();
    }
    if (!token.value) {
      sessionState.value = 'anonymous';
      return Promise.resolve();
    }
    if (pending) return pending;

    const startToken = token.value;
    sessionState.value = 'checking';
    const task = (async () => {
      try {
        const me = await authApi.me({ presentFailure: () => true });
        if (token.value !== startToken) return;
        user.value = me;
        sessionState.value = 'authenticated';
        writePersistedAuth({ token: startToken, user: me });
      } catch (cause) {
        if (token.value !== startToken) return;
        if (isApiError(cause) && isUnauthorizedError(cause)) {
          clear();
          return;
        }
        sessionState.value = 'failed';
        throw cause;
      }
    })();
    pending = task;
    task.then(
      () => {
        if (pending === task) pending = null;
      },
      () => {
        if (pending === task) pending = null;
      },
    );
    return task;
  }

  return {
    token,
    user,
    sessionState,
    loggingOut,
    authenticated,
    setAuth,
    setUser,
    login,
    changePassword,
    setLoggingOut,
    clear,
    ensureSession,
  };
});
