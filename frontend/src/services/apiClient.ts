/**
 * Open Church Backend API Client
 *
 * All database and Supabase communication is executed strictly through the
 * Node.js Express backend. The frontend NEVER accesses Supabase directly.
 */

const normalizeApiBaseUrl = (raw?: string): string => {
  // In production on Vercel, route through same-origin /api rewrite proxy so
  // ISP/router DNS caching on *.onrender.com and cross-origin preflights never fail.
  if (
    typeof window !== 'undefined' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1'
  ) {
    return '/api';
  }
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return 'http://localhost:5000/api';
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
};

const API_BASE_URL = normalizeApiBaseUrl(import.meta.env.VITE_API_URL as string | undefined);

const TOKEN_KEY = 'open_church_auth_token';

export const getStoredToken = (): string | null => {
  return localStorage.getItem(TOKEN_KEY);
};

export const setStoredToken = (token: string): void => {
  localStorage.setItem(TOKEN_KEY, token);
};

export const clearStoredToken = (): void => {
  localStorage.removeItem(TOKEN_KEY);
};

interface RequestOptions {
  headers?: Record<string, string>;
  tenantId?: string;
  /** Safe to send again if the connection drops (the server gives the same answer). */
  retry?: boolean;
}

async function request<T>(
  endpoint: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' = 'GET',
  body?: unknown,
  options?: RequestOptions
): Promise<T> {
  const url = `${API_BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  const token = getStoredToken();

  const headers: Record<string, string> = {
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options?.headers || {}),
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  if (options?.tenantId) {
    headers['X-Tenant-Id'] = options.tenantId;
  }

  // GETs (and calls marked retry) try again when the connection drops — e.g. while the server wakes up.
  // On iPhone a dropped request shows as "Load failed".
  const attempts = method === 'GET' || options?.retry ? 3 : 1;
  let res: Response | null = null;
  for (let i = 0; i < attempts; i++) {
    try {
      res = await fetch(url, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
      break;
    } catch (err) {
      if (i === attempts - 1) {
        throw new Error(
          err instanceof TypeError
            ? 'Could not reach Open Church. Check your internet connection and try again.'
            : err instanceof Error
              ? err.message
              : 'Network error'
        );
      }
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  if (!res) throw new Error('Could not reach Open Church.');

  if (!res.ok) {
    let errorMessage = `API request failed: ${res.status} ${res.statusText}`;
    try {
      const errJson = await res.json();
      if (errJson?.error) {
        errorMessage = errJson.error;
      }
    } catch {
      // ignore
    }
    throw new Error(errorMessage);
  }

  return res.json() as Promise<T>;
}

export const apiClient = {
  get: <T>(endpoint: string, options?: RequestOptions) =>
    request<T>(endpoint, 'GET', undefined, options),
  post: <T>(endpoint: string, body?: unknown, options?: RequestOptions) =>
    request<T>(endpoint, 'POST', body, options),
  patch: <T>(endpoint: string, body?: unknown, options?: RequestOptions) =>
    request<T>(endpoint, 'PATCH', body, options),
  put: <T>(endpoint: string, body?: unknown, options?: RequestOptions) =>
    request<T>(endpoint, 'PUT', body, options),
  delete: <T>(endpoint: string, options?: RequestOptions) =>
    request<T>(endpoint, 'DELETE', undefined, options),
  getBaseUrl: () => API_BASE_URL,
  /** Wake the server early (it sleeps when unused) so sign-in doesn't wait on it. */
  warmUp: () => {
    void fetch(`${API_BASE_URL}/health`, { cache: 'no-store' }).catch(() => {});
  },
};

