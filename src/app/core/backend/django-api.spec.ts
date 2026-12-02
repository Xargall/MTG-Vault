import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { environment } from '../../../environments/environment';
import { ApiError, DjangoApi } from './django-api';
import { DjangoAuth } from './django-auth';
import { Injector } from '@angular/core';

const KEY = 'tcgvault.django.session';
const user = { id: 'u1', email: null, is_anonymous: true, created_at: '2026-01-01T00:00:00Z', user_metadata: {}, app_metadata: {} };
const tokens = (n: number, expiresIn = 3600) => ({
  access_token: `a${n}`,
  refresh_token: `r${n}`,
  token_type: 'bearer',
  expires_in: expiresIn,
  user,
});

interface Call {
  method: string;
  url: string;
  auth?: string;
  body?: unknown;
}

describe('DjangoApi / DjangoAuth', () => {
  let calls: Call[];
  let respond: (c: Call) => { status: number; json?: unknown };

  const make = () => {
    const injector = Injector.create({
      providers: [
        { provide: DjangoApi, useClass: DjangoApi, deps: [] },
        { provide: DjangoAuth, useClass: DjangoAuth, deps: [DjangoApi] },
      ],
    });
    return { api: injector.get(DjangoApi), auth: injector.get(DjangoAuth) };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    (environment as { backupApiUrl?: string }).backupApiUrl = 'http://api.test/';
    calls = [];
    respond = () => ({ status: 200, json: tokens(1) });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const headers = (init.headers ?? {}) as Record<string, string>;
      const call = {
        method: init.method ?? 'GET',
        url,
        auth: headers['Authorization'],
        body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body,
      };
      calls.push(call);
      const { status, json } = respond(call);
      return { ok: status < 400, status, json: async () => json };
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('meldet als Gast an, speichert die Session und meldet die frische Anmeldung', async () => {
    const { api, auth } = make();
    const signedIn = vi.fn();
    auth.onSignedIn(signedIn);
    expect(await auth.signInAnonymously()).toBe(true);
    expect(calls[0]).toMatchObject({ method: 'POST', url: 'http://api.test/auth/guest/' });
    expect(api.session()?.access_token).toBe('a1');
    expect(JSON.parse(localStorage.getItem(KEY)!).refresh_token).toBe('r1');
    expect(signedIn).toHaveBeenCalledTimes(1);
  });

  it('stellt eine gespeicherte Session beim Start wieder her, ohne "frische Anmeldung"', async () => {
    localStorage.setItem(KEY, JSON.stringify({ access_token: 'a9', refresh_token: 'r9', expires_at: Date.now() + 3_600_000, user }));
    const { api, auth } = make();
    const signedIn = vi.fn();
    auth.onSignedIn(signedIn);
    await api.ready;
    expect(api.session()?.access_token).toBe('a9');
    expect(signedIn).not.toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it('erneuert eine fast abgelaufene Session beim Start (ready wartet darauf)', async () => {
    localStorage.setItem(KEY, JSON.stringify({ access_token: 'old', refresh_token: 'r0', expires_at: Date.now() + 5_000, user }));
    respond = () => ({ status: 200, json: tokens(2) });
    const { api } = make();
    await api.ready;
    expect(calls[0]).toMatchObject({ url: 'http://api.test/auth/refresh/', body: { refresh_token: 'r0' } });
    expect(api.session()?.access_token).toBe('a2');
  });

  it('wiederholt bei 401 einmal nach einer Erneuerung', async () => {
    const { api } = make();
    await api.login('/auth/guest/', {});
    respond = (c) =>
      c.url.endsWith('/auth/refresh/')
        ? { status: 200, json: tokens(2) }
        : c.auth === 'Bearer a1'
          ? { status: 401, json: { detail: 'expired' } }
          : { status: 200, json: { ok: true } };
    expect(await api.request('GET', '/me/')).toEqual({ ok: true });
    expect(calls.map((c) => `${c.url.replace('http://api.test', '')} ${c.auth ?? ''}`.trim())).toEqual([
      '/auth/guest/',
      '/me/ Bearer a1',
      '/auth/refresh/',
      '/me/ Bearer a2',
    ]);
  });

  it('meldet ab, wenn die Erneuerung abgelehnt wird (Kette ungültig), behält die Session aber bei Netzwerkfehlern', async () => {
    const { api } = make();
    await api.login('/auth/guest/', {});
    respond = () => ({ status: 401, json: { detail: 'invalid_refresh_token' } });
    await expect(api.request('GET', '/me/')).rejects.toBeInstanceOf(ApiError);
    expect(api.session()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();

    await api.login('/auth/guest/', {}).catch(() => undefined);
    respond = () => ({ status: 200, json: tokens(3) });
    await api.login('/auth/guest/', {});
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    expect(await api.refresh('a3')).toBe(false); // Server lehnte a3 ab, Erneuerung scheitert am Netz
    expect(api.session()).not.toBeNull();
  });

  it('führt parallele Erneuerungen zu einer zusammen (Refresh-Tokens rotieren)', async () => {
    const { api } = make();
    await api.login('/auth/guest/', {});
    localStorage.setItem(KEY, JSON.stringify({ ...JSON.parse(localStorage.getItem(KEY)!), expires_at: Date.now() + 1000 }));
    respond = () => ({ status: 200, json: tokens(2) });
    calls.length = 0;
    await Promise.all([api.refresh(), api.refresh(), api.refresh()]);
    expect(calls.filter((c) => c.url.endsWith('/auth/refresh/'))).toHaveLength(1);
  });

  it('übernimmt die Erneuerung eines anderen Tabs, statt dasselbe Refresh-Token noch einmal zu verwenden', async () => {
    const { api } = make();
    await api.login('/auth/guest/', {});
    // anderer Tab hat inzwischen erneuert und frische Tokens gespeichert
    localStorage.setItem(KEY, JSON.stringify({ access_token: 'a7', refresh_token: 'r7', expires_at: Date.now() + 3_600_000, user }));
    calls.length = 0;
    expect(await api.refresh()).toBe(true);
    expect(calls).toHaveLength(0);
    expect(api.session()?.access_token).toBe('a7');
  });

  it('Metadaten: PATCH /me/ mit Merge und lokale Session wird nachgezogen', async () => {
    const { api, auth } = make();
    await api.login('/auth/guest/', {});
    respond = () => ({ status: 200, json: { user_metadata: { display_name: 'Jo' } } });
    await auth.updateUserMetadata({ display_name: 'Jo' });
    expect(calls.at(-1)).toMatchObject({ method: 'PATCH', url: 'http://api.test/me/', body: { user_metadata_merge: { display_name: 'Jo' } } });
    expect(api.session()?.user.user_metadata).toEqual({ display_name: 'Jo' });
  });

  it('Einladung: verify ohne Login, ungültiger Code -> null; redeem/isInvited mit Login', async () => {
    const { api, auth } = make();
    respond = () => ({ status: 200, json: { token: 'tok' } });
    expect(await auth.verifyInvite('CODE')).toBe('tok');
    expect(calls[0].auth).toBeUndefined();
    respond = () => ({ status: 400, json: { detail: 'invite_invalid' } });
    expect(await auth.verifyInvite('BAD')).toBeNull();
    await api.login('/auth/guest/', {}).catch(() => undefined);
    respond = () => ({ status: 200, json: tokens(1) });
    await api.login('/auth/guest/', {});
    respond = () => ({ status: 200, json: { redeemed: true } });
    expect(await auth.redeemInvite('tok')).toBe(true);
    respond = () => ({ status: 200, json: { is_invited: false } });
    expect(await auth.isInvited()).toBe(false);
  });

  it('Abmelden widerruft den Refresh-Token serverseitig und leert den Speicher', async () => {
    const { api, auth } = make();
    await api.login('/auth/guest/', {});
    respond = () => ({ status: 204 });
    await auth.signOut();
    expect(calls.at(-1)).toMatchObject({ url: 'http://api.test/auth/logout/', body: { refresh_token: 'r1' } });
    expect(api.session()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('Google ohne client id schlägt klar fehl', async () => {
    const { auth } = make();
    await expect(auth.signInWithGoogle()).rejects.toThrow('google_not_configured');
  });
});
