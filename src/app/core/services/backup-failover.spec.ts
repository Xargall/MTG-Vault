import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { environment } from '../../../environments/environment';
import { backupReadMode, failoverFetch, translateRead } from './backup-failover';

const sb = (path: string) => new URL(`https://x.supabase.co/rest/v1/${path}`);

describe('translateRead', () => {
  it('übersetzt eq/in/is/order/limit/offset in Django-Parameter', () => {
    const t = translateRead(
      sb('collection_cards?select=*&game_id=eq.g1&card_id=in.(a,"b,c")&oracle_id=is.null&set_code=not.is.null&foil=eq.true&order=created_at.desc,id.asc&limit=50&offset=100'),
      null,
    )!;
    expect(t.path).toBe('/api/collection-cards/');
    expect(t.query.toString()).toBe(
      'game_id=g1&card_id__in=a&card_id__in=b%2Cc&oracle_id__isnull=true&set_code__isnull=false&foil=true&ordering=-created_at%2Cid&limit=50&offset=100',
    );
  });

  it('übersetzt imatch (Wortgrenze) und not.ilike-Präfix für die Karten-Mirrors', () => {
    const q = (p: string) => translateRead(sb(`scryfall_cards?${p}`), null);
    expect(q('name=imatch.%5Cysol')!.query.get('name__iregex')).toBe('\\ysol');
    expect(q('type_line=not.ilike.Basic%20Land%25')!.query.get('type_line__not_istartswith')).toBe('Basic Land');
    expect(q('type_line=not.ilike.%25Land')).toBeNull(); // nur Präfix-Negation ist abbildbar
  });

  it('bildet ilike-Muster ab und lehnt Unübersetzbares ab', () => {
    const q = (p: string) => translateRead(sb(`scryfall_cards?${p}`), null);
    expect(q('name=ilike.Light%25')!.query.get('name__istartswith')).toBe('Light');
    expect(q('name=ilike.%25bolt%25')!.query.get('name__icontains')).toBe('bolt');
    expect(q('name=ilike.Exact')!.query.get('name__iexact')).toBe('Exact');
    expect(q('name=ilike.%25bolt')).toBeNull();
    expect(q('name=ilike.a_b%25')).toBeNull();
    expect(q('id=gt.5')).toBeNull();
    expect(translateRead(sb('decks?select=*,deck_cards(*)'), null)).toBeNull();
    expect(translateRead(sb('profiles?select=*'), null)).toBeNull(); // Tabelle nicht gespiegelt
  });

  it('setzt PostgREST-Defaultlimit und liest single aus dem Accept-Header', () => {
    expect(translateRead(sb('decks?select=*'), null)!.query.get('limit')).toBe('1000');
    expect(translateRead(sb('games?select=*'), null)!.query.has('limit')).toBe(false);
    expect(translateRead(sb('decks?select=*'), 'application/vnd.pgrst.object+json')!.single).toBe(true);
  });
});

describe('failoverFetch', () => {
  const USER = { Authorization: 'Bearer user.jwt' };
  let calls: string[];
  let supabaseDown: boolean | 'hang';
  let backup: (url: string) => Response;

  const real = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    if (url.startsWith('http://backup.test')) return backup(url);
    if (supabaseDown === 'hang') return new Promise<Response>((_, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
    if (supabaseDown) throw new TypeError('Failed to fetch');
    return new Response('[{"id":"sb"}]', { status: 200 });
  }) as typeof fetch;

  beforeEach(() => {
    calls = [];
    supabaseDown = false;
    backupReadMode.set(false);
    (environment as { backupApiUrl?: string }).backupApiUrl = 'http://backup.test';
    backup = () => new Response(JSON.stringify({ count: 1, results: [{ id: 'dj', quantity: 2, extra: 1 }] }));
    vi.stubGlobal('fetch', real);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reicht normale Antworten unverändert durch', async () => {
    const res = await failoverFetch(real)('https://x.supabase.co/rest/v1/decks?select=*&game_id=eq.g', { headers: USER });
    expect(await res.json()).toEqual([{ id: 'sb' }]);
    expect(calls).toHaveLength(1);
    expect(backupReadMode()).toBe(false);
  });

  it('liest bei Netzwerkfehler aus dem Backup, projiziert Spalten und meldet den Backup-Modus', async () => {
    supabaseDown = true;
    const f = failoverFetch(real);
    const res = await f('https://x.supabase.co/rest/v1/collection_cards?select=id,quantity&game_id=eq.g', { headers: USER });
    expect(await res.json()).toEqual([{ id: 'dj', quantity: 2 }]);
    expect(calls[1]).toBe('GET http://backup.test/api/collection-cards/?game_id=g&limit=1000');
    expect(backupReadMode()).toBe(true);
  });

  it('weicht auch bei 5xx aus und beantwortet .single() mit einem Objekt', async () => {
    const f = failoverFetch(((i: RequestInfo | URL, init?: RequestInit) =>
      String(i).startsWith('http://backup.test') ? real(i, init) : Promise.resolve(new Response('x', { status: 503 }))) as typeof fetch);
    const res = await f('https://x.supabase.co/rest/v1/decks?select=*&id=eq.1', {
      headers: { ...USER, Accept: 'application/vnd.pgrst.object+json' },
    });
    expect(await res.json()).toEqual({ id: 'dj', quantity: 2, extra: 1 });
  });

  it('wechselt bei hängendem Supabase nach dem Timeout und überspringt es danach (Breaker)', async () => {
    vi.useFakeTimers();
    supabaseDown = 'hang';
    const f = failoverFetch(real);
    const p = f('https://x.supabase.co/rest/v1/decks?select=*', { headers: USER });
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await p).ok).toBe(true);
    calls.length = 0;
    await f('https://x.supabase.co/rest/v1/decks?select=*', { headers: USER });
    expect(calls).toHaveLength(1); // direkt Backup, kein erneutes Warten auf Supabase
    vi.useRealTimers();
  });

  it('übersetzt RPCs (POST-Body bzw. GET-Parameter)', async () => {
    supabaseDown = true;
    backup = () => new Response('[{"set_code":"A-1"}]');
    const f = failoverFetch(real);
    await f('https://x.supabase.co/rest/v1/rpc/scryfall_cards_by_name', { method: 'POST', headers: USER, body: '{"names":["Fire, Ice"]}' });
    await f('https://x.supabase.co/rest/v1/rpc/match_yugioh_print_code', { method: 'POST', headers: USER, body: '{"p_code":"LOB-EN0O5","p_limit":3}' });
    expect(calls).toContain('POST http://backup.test/api/rpc/scryfall-cards-by-name/');
    expect(calls).toContain('GET http://backup.test/api/rpc/match-yugioh-print-code/?code=LOB-EN0O5&limit=3');
  });

  it('leitet Schreibzugriffe, Auth und Anon-Requests nie um', async () => {
    supabaseDown = true;
    const f = failoverFetch(real);
    await expect(f('https://x.supabase.co/rest/v1/wishlist', { method: 'POST', headers: USER, body: '{}' })).rejects.toThrow();
    await expect(f('https://x.supabase.co/auth/v1/user', { headers: USER })).rejects.toThrow();
    await expect(f('https://x.supabase.co/rest/v1/decks?select=*', { headers: { Authorization: `Bearer ${environment.supabaseAnonKey}` } })).rejects.toThrow();
    expect(calls.some((c) => c.includes('backup.test'))).toBe(false);
  });

  it('bleibt komplett aus ohne backupApiUrl', async () => {
    (environment as { backupApiUrl?: string }).backupApiUrl = '';
    supabaseDown = true;
    await expect(failoverFetch(real)('https://x.supabase.co/rest/v1/decks?select=*', { headers: USER })).rejects.toThrow();
    expect(calls).toHaveLength(1);
  });

  it('gibt bei Backup-Fehler den ursprünglichen Supabase-Fehler zurück', async () => {
    supabaseDown = true;
    backup = () => new Response('no', { status: 500 });
    await expect(failoverFetch(real)('https://x.supabase.co/rest/v1/decks?select=*', { headers: USER })).rejects.toThrow('Failed to fetch');
  });
});

describe('failoverFetch mit langen in-Listen', () => {
  it('teilt sehr lange IN-Listen in mehrere Backup-Requests', async () => {
    (environment as { backupApiUrl?: string }).backupApiUrl = 'http://backup.test';
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (i: RequestInfo | URL) => {
      urls.push(String(i));
      return new Response(JSON.stringify({ results: [{ id: urls.length }] }));
    });
    const f = failoverFetch((async () => {
      throw new TypeError('down');
    }) as typeof fetch);
    const ids = Array.from({ length: 95 }, (_, i) => `id${i}`).join(',');
    const res = await f(`https://x.supabase.co/rest/v1/scryfall_cards?select=*&id=in.(${ids})`, { headers: { Authorization: 'Bearer u.jwt' } });
    expect(urls).toHaveLength(3); // 40 + 40 + 15
    expect(await res.json()).toHaveLength(3);
    expect(Math.max(...urls.map((u) => u.length))).toBeLessThan(4000);
    vi.unstubAllGlobals();
  });
});
