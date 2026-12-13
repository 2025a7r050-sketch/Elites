import { getServerUrl } from '../config/serverConfig';
import type { ApiErrorResponse, ApiSuccessResponse, AuthUser } from '../types/api';
import { authStorage } from './authStorage';

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, status: number, code: string, details?: unknown) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

type SessionExpiredListener = () => void;
type TokenRefreshedListener = (token: string, user: AuthUser) => void;

let onSessionExpired: SessionExpiredListener | null = null;
let onTokenRefreshed: TokenRefreshedListener | null = null;
let refreshPromise: Promise<string | null> | null = null;

export function registerAuthCallbacks(callbacks: {
  onSessionExpired: SessionExpiredListener;
  onTokenRefreshed: TokenRefreshedListener;
}) {
  onSessionExpired = callbacks.onSessionExpired;
  onTokenRefreshed = callbacks.onTokenRefreshed;
}

async function attemptRefreshToken(): Promise<string | null> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      const baseUrl = await getServerUrl();
      const response = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          Accept: 'application/json',
        },
      });

      if (!response.ok) {
        await authStorage.clearSession();
        onSessionExpired?.();
        return null;
      }

      const body = (await response.json()) as ApiSuccessResponse<{
        accessToken: string;
        user: AuthUser;
      }>;
      await authStorage.setSession(body.data.accessToken, body.data.user);
      onTokenRefreshed?.(body.data.accessToken, body.data.user);
      return body.data.accessToken;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    auth?: boolean;
    retryOnUnauthorized?: boolean;
  } = {},
): Promise<T> {
  const {
    method = 'GET',
    body,
    auth = true,
    retryOnUnauthorized = true,
  } = options;

  const baseUrl = await getServerUrl();
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  if (auth) {
    const token = await authStorage.getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    credentials: 'include',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (response.status === 401 && auth && retryOnUnauthorized) {
    const newToken = await attemptRefreshToken();
    if (newToken) {
      return apiRequest<T>(path, {
        ...options,
        retryOnUnauthorized: false,
      });
    }
  }

  const json = (await response.json().catch(() => null)) as
    | ApiSuccessResponse<T>
    | ApiErrorResponse
    | null;

  if (!response.ok || !json || !json.success) {
    const errPayload = json && !json.success ? json.error : null;
    throw new ApiClientError(
      errPayload?.message ?? `Request failed with status ${response.status}`,
      response.status,
      errPayload?.code ?? 'HTTP_ERROR',
      errPayload?.details,
    );
  }

  return json.data;
}
