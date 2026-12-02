import { signal } from '@angular/core';

import { environment } from '../../../environments/environment';

/**
 * Read-Failover: Ist Supabase nicht erreichbar (Netzwerkfehler, Timeout, 5xx), werden LESENDE PostgREST-Abfragen
 * an das Django-Backup (`environment.backupApiUrl`) umgeleitet und dort 1:1 beantwortet - die Services merken
 * nichts davon, weil die Antwort dieselbe Form wie die von Supabase hat. Schreiben wird nie umgeleitet.
 * Ohne backupApiUrl ist das komplett aus.
 */

/** true, solange die letzte Antwort aus dem Backup kam (für Hinweis im UI). */
export const backupReadMode = signal(false);

const TABLES: Record<string, string> = {
  games: 'games',
  collection_cards: 'collection-cards',
  decks: 'decks',
  deck_cards: 'deck-cards',
  wishlist: 'wishlist',
  scryfall_cards: 'scryfall-cards',
  ygoprodeck_cards: 'ygoprodeck-cards',
  ygoprodeck_print_codes: 'ygoprodeck-print-codes',
};

// RPC -> [Django-Pfad, Methode, Argumente -> Query-Parameter (nur GET)]
const RPCS: Record<string, { path: string; get?: Record<string, string> }> = {
  scryfall_cards_by_name: { path: 'scryfall-cards-by-name' },
  scryfall_cards_localized: { path: 'scryfall-cards-localized' },
  match_yugioh_print_code: {
    path: 'match-yugioh-print-code',
    get: { p_code: 'code', p_max_distance: 'max_distance', p_limit: 'limit' },
  },
  match_yugioh_set_prefix: {
    path: 'match-yugioh-set-prefix',
    get: { p_prefix: 'prefix', p_max_distance: 'max_distance', p_limit: 'limit' },
  },
  match_yugioh_print_code_in_set: {
    path: 'match-yugioh-print-code-in-set',
    get: { p_set_prefix: 'set_prefix', p_code: 'code', p_limit: 'limit' },
  },
};

const SUPABASE_TIMEOUT_MS = 10_000;
const BREAKER_MS = 30_000; // nach einem Ausfall so lange nicht erneut Supabase abwarten

/** Wert-Liste aus `(a,"b,c",d)` */
function parseList(raw: string): string[] | null {
  if (!raw.startsWith('(') || !raw.endsWith(')')) return null;
  const body = raw.slice(1, -1);
  if (body === '') return [];
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted && c === '\\' && i + 1 < body.length) cur += body[++i];
    else if (c === '"') quoted = !quoted;
    else if (c === ',' && !quoted) (out.push(cur), (cur = ''));
    else cur += c;
  }
  if (quoted) return null;
  out.push(cur);
  return out;
}

/** ilike-Muster -> [Django-Lookup, Wert]; null bei Wildcards, die wir nicht exakt abbilden können (z. B. `%x`). */
function ilike(pattern: string): [string, string] | null {
  const lead = pattern.startsWith('%');
  const trail = pattern.endsWith('%') && !pattern.endsWith('\\%');
  const core = pattern.slice(lead ? 1 : 0, trail ? -1 : undefined);
  if (/(^|[^\\])[%_*]/.test(core) || (lead && !trail)) return null;
  const value = core.replace(/\\([%_\\])/g, '$1');
  return [lead ? 'icontains' : trail ? 'istartswith' : 'iexact', value];
}

export interface Translated {
  path: string; // relativ zu backupApiUrl
  query: URLSearchParams;
  columns: string[] | null; // null = alle
  single: boolean;
}

/** PostgREST-GET-URL -> Django-Anfrage; null = nicht übersetzbar (dann bleibt es beim Supabase-Fehler). */
export function translateRead(url: URL, accept: string | null): Translated | null {
  const table = url.pathname.replace(/^.*\/rest\/v1\//, '');
  const target = TABLES[table];
  if (!target) return null;
  const q = new URLSearchParams();
  let columns: string[] | null = null;
  for (const [key, value] of url.searchParams) {
    if (key === 'select') {
      if (value.includes('(')) return null; // Joins/Embedding nicht abbildbar
      columns = value.trim() === '*' ? null : value.split(',').map((c) => c.trim());
    } else if (key === 'limit' || key === 'offset') {
      q.set(key, value);
    } else if (key === 'order') {
      const parts = value.split(',').map((p) => p.split('.'));
      q.set('ordering', parts.map(([col, dir]) => (dir === 'desc' ? '-' : '') + col).join(','));
    } else {
      const dot = value.indexOf('.');
      const op = value.slice(0, dot);
      const arg = value.slice(dot + 1);
      if (op === 'eq') q.append(key, arg);
      else if (op === 'in') {
        const list = parseList(arg);
        if (!list) return null;
        if (list.length === 0) q.append(`${key}__in`, '\u0000'); // leere Liste -> keine Treffer
        list.forEach((v) => q.append(`${key}__in`, v));
      } else if (op === 'is' && arg === 'null') q.append(`${key}__isnull`, 'true');
      else if (op === 'is' && (arg === 'true' || arg === 'false')) q.append(key, arg);
      else if (op === 'not' && arg === 'is.null') q.append(`${key}__isnull`, 'false');
      else if (op === 'imatch') q.append(`${key}__iregex`, arg);
      else if (op === 'not' && arg.startsWith('ilike.')) {
        const m = ilike(arg.slice(6));
        if (m?.[0] !== 'istartswith') return null;
        q.append(`${key}__not_istartswith`, m[1]);
      } else if (op === 'ilike') {
        const m = ilike(arg);
        if (!m) return null;
        q.append(`${key}__${m[0]}`, m[1]);
      } else return null; // gt/lt/or/not.ilike/... bewusst nicht unterstützt
    }
  }
  if (target !== 'games' && !q.has('limit')) q.set('limit', '1000'); // wie PostgREST-Default
  if (Number(q.get('limit')) > 5000) q.set('limit', '5000');
  return { path: `/api/${target}/`, query: q, columns, single: !!accept?.includes('vnd.pgrst.object') };
}

function project(rows: Record<string, unknown>[], columns: string[] | null) {
  if (!columns) return rows;
  return rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c]])));
}

function bearer(init?: RequestInit, input?: RequestInfo | URL): string | null {
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  const auth = headers.get('authorization');
  return auth && auth !== `Bearer ${environment.supabaseAnonKey}` ? auth : null; // nur ein echtes User-Token taugt
}

const json = (body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', ...extra } });

const IN_CHUNK = 40; // gunicorn lehnt Request-Lines > 4094 Zeichen ab; 40 UUIDs bleiben deutlich darunter

/** Lange `__in`-Listen in mehrere Requests teilen und die Zeilen zusammenführen. */
async function getChunked(query: URLSearchParams, get: (q: URLSearchParams) => Promise<Record<string, unknown>[]>) {
  const key = [...new Set(query.keys())].find((k) => k.endsWith('__in') && query.getAll(k).length > IN_CHUNK);
  if (!key) return get(query);
  const values = query.getAll(key);
  const rest = new URLSearchParams([...query].filter(([k]) => k !== key));
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < values.length; i += IN_CHUNK) {
    const q = new URLSearchParams(rest);
    values.slice(i, i + IN_CHUNK).forEach((v) => q.append(key, v));
    out.push(...(await get(q)));
  }
  return out;
}

async function fromBackup(url: URL, init: RequestInit | undefined, input: RequestInfo | URL): Promise<Response | null> {
  const base = environment.backupApiUrl?.replace(/\/$/, '');
  const auth = bearer(init, input);
  if (!base || !auth) return null;
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const isRpc = url.pathname.includes('/rest/v1/rpc/');

  if (method === 'GET' && !isRpc) {
    const t = translateRead(url, new Headers(init?.headers).get('accept'));
    if (!t) return null;
    const get = async (q: URLSearchParams) => {
      const r = await fetch(`${base}${t.path}?${q}`, { headers: { Authorization: auth } });
      if (!r.ok) throw new Error(`backup ${r.status}`);
      const data = await r.json();
      return (Array.isArray(data) ? data : (data.results ?? [])) as Record<string, unknown>[];
    };
    const rows = project(await getChunked(t.query, get), t.columns);
    if (!t.single) return json(rows);
    return rows.length ? json(rows[0]) : new Response(null, { status: 406 }); // wie PostgREST bei .single() ohne Treffer
  }

  if (method === 'POST' && isRpc) {
    const rpc = RPCS[url.pathname.split('/rpc/')[1]];
    if (!rpc || typeof init?.body !== 'string') return null;
    let res: Response;
    if (rpc.get) {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(JSON.parse(init.body) as Record<string, unknown>)) {
        if (rpc.get[k] && v != null) q.set(rpc.get[k], String(v));
      }
      res = await fetch(`${base}/api/rpc/${rpc.path}/?${q}`, { headers: { Authorization: auth } });
    } else {
      res = await fetch(`${base}/api/rpc/${rpc.path}/`, {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: init.body,
      });
    }
    return res.ok ? json(await res.json()) : null;
  }
  return null;
}

/** Django-Modus: Karten-Mirror-Tabellen (scryfall_cards, ygoprodeck_*) und deren RPCs werden immer aus Django gelesen - gleiche Übersetzung wie beim Failover, nur ohne Supabase-Versuch. */
export function mirrorFetch(getToken: () => Promise<string | null>): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    const token = await getToken();
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (token) headers.set('authorization', `Bearer ${token}`);
    const res = await fromBackup(url, { ...init, headers }, input).catch(() => null);
    return res ?? new Response(JSON.stringify({ message: 'Anfrage im Django-Modus nicht unterstützt' }), { status: 400, headers: { 'content-type': 'application/json' } });
  };
}

/** Fetch für den Supabase-Client: normal durchreichen, bei Ausfall lesend aus dem Backup antworten. */
export function failoverFetch(realFetch: typeof fetch = (...a) => fetch(...a)): typeof fetch {
  let brokenUntil = 0;
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const isRead =
      url.pathname.includes('/rest/v1/') &&
      (method === 'GET' || (method === 'POST' && url.pathname.includes('/rest/v1/rpc/') && !!RPCS[url.pathname.split('/rpc/')[1]]));
    // Schreibzugriffe nie umleiten und nie per Timeout abbrechen (sie könnten trotzdem durchlaufen)
    if (!environment.backupApiUrl || !isRead) return realFetch(input, init);

    const tryBackup = async (cause: unknown) => {
      brokenUntil = Date.now() + BREAKER_MS;
      const res = await fromBackup(url, init, input).catch(() => null);
      if (res) {
        backupReadMode.set(true);
        return res;
      }
      if (cause instanceof Response) return cause;
      throw cause;
    };

    if (Date.now() < brokenUntil) {
      const res = await fromBackup(url, init, input).catch(() => null);
      if (res) return res;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), SUPABASE_TIMEOUT_MS);
    init?.signal?.addEventListener('abort', () => ctrl.abort());
    try {
      const res = await realFetch(input, { ...init, signal: ctrl.signal });
      if (res.status >= 500) return await tryBackup(res);
      if (Date.now() >= brokenUntil) backupReadMode.set(false);
      return res;
    } catch (e) {
      if (init?.signal?.aborted) throw e; // vom Aufrufer abgebrochen, kein Ausfall
      return tryBackup(e);
    } finally {
      clearTimeout(timer);
    }
  };
}
