import { Injector } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { environment } from '../../../environments/environment';
import { BackupSyncService } from './backup-sync.service';
import { SupabaseService } from './supabase.service';

type Row = Record<string, unknown>;

/** Minimaler Supabase-Ersatz: from().select().in()/eq()/order()/range() über In-Memory-Tabellen. */
function fakeSupabase(
  tables: Record<string, Row[]>,
  user: Record<string, unknown> = { id: 'u1', is_anonymous: false },
) {
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    const q: Record<string, unknown> = {
      select: () => q,
      in: (col: string, vals: unknown[]) => ((rows = rows.filter((r) => vals.includes(r[col]))), q),
      eq: (col: string, v: unknown) => ((rows = rows.filter((r) => r[col] === v)), q),
      order: () => q,
      range: (a: number, b: number) => ((rows = rows.slice(a, b + 1)), q),
      then: (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null }),
    };
    return q;
  };
  return {
    client: {
      from,
      auth: {
        getSession: async () => ({ data: { session: { access_token: 'tok', user } } }),
        getUser: async () => ({
          data: { user: { ...user, user_metadata: { display_name: 'Jo' } } },
          error: null,
        }),
      },
      storage: {
        from: () => ({
          download: async (path: string) =>
            path.endsWith('gone.jpg')
              ? { data: null, error: { message: 'Object not found' } }
              : { data: new Blob(['jpegbytes'], { type: 'image/jpeg' }), error: null },
        }),
      },
    },
    session: () => ({ user }),
  };
}

function setup(tables: Record<string, Row[]>, user?: Record<string, unknown>) {
  const injector = Injector.create({
    providers: [
      { provide: SupabaseService, useValue: fakeSupabase(tables, user) },
      { provide: BackupSyncService, useClass: BackupSyncService, deps: [] },
    ],
  });
  return injector.get(BackupSyncService);
}

interface Call {
  method: string;
  url: string;
  body?: unknown;
}

describe('BackupSyncService', () => {
  let calls: Call[];
  let sentBodies: unknown[];
  let sentHeaders: Record<string, string>[];
  let respond: (call: Call) => { status: number; json?: unknown };

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    (environment as { backupApiUrl?: string }).backupApiUrl = 'http://backup.test';
    calls = [];
    sentBodies = [];
    sentHeaders = [];
    respond = (c) =>
      c.method === 'DELETE'
        ? { status: 204 }
        : { status: 200, json: c.method === 'GET' ? { results: [] } : [] };
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const isForm = init.body instanceof FormData;
      const call = {
        method: init.method ?? 'GET',
        url,
        body: init.body && !isForm ? JSON.parse(init.body as string) : undefined,
      };
      calls.push(call);
      sentBodies.push(init.body);
      sentHeaders.push((init.headers ?? {}) as Record<string, string>);
      const { status, json } = respond(call);
      return { ok: status < 400, status, json: async () => json, text: async () => 'err' };
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('schickt Supabase-Zeilen unverändert und löscht in Supabase fehlende IDs (ids-Job)', async () => {
    const row = {
      id: 'r1',
      user_id: 'u1',
      game_id: 'g1',
      name: 'Deck',
      created_at: '2026-01-02T03:04:05.123456+00:00',
    };
    const svc = setup({ decks: [row] });
    svc.syncIds('decks', ['r1', 'r2']);
    await svc.flush();

    expect(calls).toEqual([
      { method: 'POST', url: 'http://backup.test/api/decks/bulk/', body: [row] },
      { method: 'DELETE', url: 'http://backup.test/api/decks/r2/', body: undefined },
    ]);
  });

  it('gleicht einen Scope ab: Zeilen hochladen, nur in Django vorhandene Reste löschen', async () => {
    const mine = { id: 'c1', deck_id: 'd1', card_id: 'a', quantity: 2 };
    const svc = setup({
      deck_cards: [mine, { id: 'c9', deck_id: 'd2', card_id: 'b', quantity: 1 }],
    });
    respond = (c) =>
      c.method === 'GET'
        ? { status: 200, json: { results: [{ id: 'c1' }, { id: 'stale' }] } }
        : c.method === 'DELETE'
          ? { status: 204 }
          : { status: 200, json: [] };
    svc.syncScope('deck_cards', { deck_id: 'd1' });
    await svc.flush();

    expect(calls.map((c) => `${c.method} ${c.url.replace('http://backup.test/api/', '')}`)).toEqual(
      [
        'POST deck-cards/bulk/',
        'GET deck-cards/?deck_id=d1&limit=5000&offset=0',
        'DELETE deck-cards/stale/',
      ],
    );
    expect(calls[0].body).toEqual([mine]);
  });

  it('führt gleichartige ids-Jobs zusammen', async () => {
    const svc = setup({ wishlist: [{ id: 'a' }, { id: 'b' }] });
    svc.syncIds('wishlist', ['a']);
    svc.syncIds('wishlist', ['b', 'a']);
    await svc.flush();
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(calls[0].body).toEqual([{ id: 'a' }, { id: 'b' }]);
  });

  it('behält den Job bei vorübergehenden Fehlern und wiederholt später', async () => {
    const svc = setup({ decks: [{ id: 'r1' }] });
    respond = () => ({ status: 503 });
    svc.syncIds('decks', ['r1']);
    await svc.flush();
    expect(JSON.parse(localStorage.getItem('backupSync.queue.v1') ?? '[]')).toHaveLength(1);

    respond = () => ({ status: 200, json: [] });
    await vi.advanceTimersByTimeAsync(10_000); // Backoff-Timer
    expect(JSON.parse(localStorage.getItem('backupSync.queue.v1') ?? '[]')).toHaveLength(0);
  });

  it('verwirft dauerhaft abgelehnte Jobs (4xx), statt endlos zu wiederholen', async () => {
    const svc = setup({ decks: [{ id: 'r1' }] });
    respond = () => ({ status: 400 });
    svc.syncIds('decks', ['r1']);
    await svc.flush();
    expect(svc.rejectedJobs()).toBe(1);
    expect(JSON.parse(localStorage.getItem('backupSync.queue.v1') ?? '[]')).toHaveLength(0);
  });

  it('spiegelt das Profil (user_metadata) frisch aus Supabase nach /me/', async () => {
    const svc = setup({});
    svc.syncProfile();
    svc.syncProfile(); // doppelt eingereiht = ein Job
    await svc.flush();
    expect(calls).toEqual([
      {
        method: 'PATCH',
        url: 'http://backup.test/me/',
        body: { user_metadata: { display_name: 'Jo' } },
      },
    ]);
  });

  it('lädt den Avatar aus dem Supabase-Bucket als Multipart nach /me/avatar/', async () => {
    const svc = setup({});
    svc.syncAvatar('u1/avatar.jpg');
    await svc.flush();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('http://backup.test/me/avatar/');
    expect(calls[0].method).toBe('PUT');
    expect(sentBodies[0]).toBeInstanceOf(FormData);
    expect((sentBodies[0] as FormData).get('file')).toBeInstanceOf(Blob);
    expect(sentHeaders[0]['Content-Type']).toBeUndefined(); // Boundary setzt der Browser
  });

  it('ignoriert einen inzwischen gelöschten Avatar ohne Fehler', async () => {
    const svc = setup({});
    svc.syncAvatar('u1/gone.jpg');
    await svc.flush();
    expect(calls).toHaveLength(0);
    expect(svc.rejectedJobs()).toBe(0);
  });

  it('schickt Secrets nur im Speicher: nie in die persistente Queue, mit Retry bei 503', async () => {
    const svc = setup({});
    let attempts = 0;
    respond = () => ({ status: ++attempts === 1 ? 503 : 204 });
    svc.pushSecret('gemini_api_key', 'AIza-secret');
    await vi.advanceTimersByTimeAsync(10_000);

    expect(calls.map((c) => c.method + ' ' + c.url)).toEqual([
      'PUT http://backup.test/me/secrets/gemini_api_key/',
      'PUT http://backup.test/me/secrets/gemini_api_key/',
    ]);
    expect(calls[1].body).toEqual({ value: 'AIza-secret' });
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain('AIza-secret');
  });

  it('spiegelt weder Gäste noch bei leerer backupApiUrl', async () => {
    const guest = setup({ decks: [{ id: 'r1' }] }, { id: 'g', is_anonymous: true });
    guest.syncIds('decks', ['r1']);
    guest.pushSecret('gemini_api_key', 'x');
    (environment as { backupApiUrl?: string }).backupApiUrl = '';
    const off = setup({ decks: [{ id: 'r1' }] });
    off.syncIds('decks', ['r1']);
    await Promise.all([guest.flush(), off.flush()]);
    expect(calls).toHaveLength(0);
    expect(localStorage.getItem('backupSync.queue.v1')).toBeNull();
  });
});
