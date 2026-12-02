import { Injectable, signal } from '@angular/core';

import { environment } from '../../../environments/environment';
import { AppSession, AppUser } from './auth.port';

const STORAGE_KEY = 'tcgvault.django.session';
const REFRESH_LOCK = 'tcgvault-django-refresh';
const REFRESH_MARGIN_MS = 60_000; // refresh 1 min before expiry

interface Stored {
  access_token: string;
  refresh_token: string;
  expires_at: number; // ms
  user: AppUser;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly detail: unknown,
  ) {
    super(typeof detail === 'string' ? detail : `HTTP ${status}`);
  }
}

/** Own session against the Django backend: token storage, refresh (tab-safe) and authenticated requests. */
@Injectable({ providedIn: 'root' })
export class DjangoApi {
  readonly session = signal<AppSession | null>(null);
  readonly ready: Promise<void>;
  private stored: Stored | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private refreshing: Promise<boolean> | null = null;
  private signedInListeners: Array<() => void> = [];

  constructor() {
    this.stored = this.read();
    this.publish();
    // Another tab signed in/out or refreshed: adopt that instead of colliding with a stale refresh token
    addEventListener('storage', (e) => {
      if (e.key !== STORAGE_KEY) return;
      this.stored = this.read();
      this.publish();
    });
    this.ready = this.stored && this.stored.expires_at - Date.now() < REFRESH_MARGIN_MS ? this.refresh().then(() => undefined) : Promise.resolve();
  }

  get base(): string {
    return (environment.backupApiUrl ?? '').replace(/\/$/, '');
  }

  onSignedIn(cb: () => void) {
    this.signedInListeners.push(cb);
  }

  /** Sign-in endpoint (/auth/...): stores the session and reports the fresh sign-in. */
  async login(path: string, body: Record<string, unknown>): Promise<void> {
    const res = await this.raw('POST', path, body);
    this.store(res as SessionResponse);
    this.signedInListeners.forEach((cb) => cb());
  }

  async logout(): Promise<void> {
    const refresh = this.stored?.refresh_token;
    this.clear();
    if (refresh) await this.raw('POST', '/auth/logout/', { refresh_token: refresh }).catch(() => undefined); // best effort
  }

  /** Apply a profile change (user_metadata) to the local session. */
  patchUser(user: Partial<AppUser>) {
    if (!this.stored) return;
    this.stored = { ...this.stored, user: { ...this.stored.user, ...user } };
    this.persist();
    this.publish();
  }

  /** Authenticated request; on 401 refresh once and retry. */
  async request<T = unknown>(method: string, path: string, opts: { body?: unknown; form?: FormData; auth?: boolean } = {}): Promise<T> {
    const auth = opts.auth ?? true;
    const used = auth ? this.stored?.access_token : undefined;
    const send = () => this.raw(method, path, opts.body, opts.form, auth ? this.stored?.access_token : undefined);
    try {
      return (await send()) as T;
    } catch (e) {
      // 401 despite a token that is valid by the clock: the server rejected it -> really refresh, unless another tab was faster
      if (auth && e instanceof ApiError && e.status === 401 && this.stored && (await this.refresh(used))) return (await send()) as T;
      throw e;
    }
  }

  // ---------------------------------------------------------------- internal
  private async raw(method: string, path: string, body?: unknown, form?: FormData, token?: string): Promise<unknown> {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${this.base}${path}`, { method, headers, body: form ?? (body !== undefined ? JSON.stringify(body) : undefined) });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, data?.detail ?? data);
    return data;
  }

  /** Valid access token for calls outside request() (e.g. streaming downloads); refreshes beforehand if needed. */
  async bearer(): Promise<string | null> {
    await this.refresh();
    return this.stored?.access_token ?? null;
  }

  /** Refreshes the session; true on success. Single-flight and serialized across tabs via Web Lock (refresh tokens rotate: two parallel refreshes would make the chain be revoked as theft). */
  refresh(rejectedAccessToken?: string): Promise<boolean> {
    this.refreshing ??= this.refreshLocked(rejectedAccessToken).finally(() => (this.refreshing = null));
    return this.refreshing;
  }

  /** `rejectedAccessToken`: the token the server just rejected with 401 - then refresh regardless of the clock. */
  private async refreshLocked(rejectedAccessToken?: string): Promise<boolean> {
    const run = async () => {
      this.stored = this.read(); // another tab may have just refreshed
      const current = this.stored;
      if (!current) return false;
      const anotherTabRefreshed = rejectedAccessToken !== undefined && current.access_token !== rejectedAccessToken;
      if (anotherTabRefreshed || (rejectedAccessToken === undefined && current.expires_at - Date.now() > REFRESH_MARGIN_MS)) {
        this.publish();
        return true;
      }
      try {
        this.store((await this.raw('POST', '/auth/refresh/', { refresh_token: current.refresh_token })) as SessionResponse);
        return true;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) this.clear(); // chain invalid -> signed out
        return false; // network error: keep the session, try again later
      }
    };
    return navigator.locks ? navigator.locks.request(REFRESH_LOCK, run) : run();
  }

  private store(res: SessionResponse) {
    this.stored = {
      access_token: res.access_token,
      refresh_token: res.refresh_token,
      expires_at: Date.now() + res.expires_in * 1000,
      user: res.user,
    };
    this.persist();
    this.publish();
  }

  private persist() {
    if (this.stored) localStorage.setItem(STORAGE_KEY, JSON.stringify(this.stored));
    else localStorage.removeItem(STORAGE_KEY);
  }

  private clear() {
    this.stored = null;
    this.persist();
    this.publish();
  }

  private read(): Stored | null {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    } catch {
      return null;
    }
  }

  private publish() {
    clearTimeout(this.timer);
    const s = this.stored;
    this.session.set(s ? { access_token: s.access_token, user: s.user } : null);
    if (s) this.timer = setTimeout(() => void this.refresh(), Math.max(1_000, s.expires_at - Date.now() - REFRESH_MARGIN_MS));
  }
}

interface SessionResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: AppUser;
}
