import { Injector } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { environment } from '../../../environments/environment';
import { DjangoApi } from './django-api';
import { DjangoCollection, DjangoData, DjangoDecks, DjangoWishlist } from './django-data';

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  body?: unknown;
}

describe('Django-Datenadapter', () => {
  let calls: Call[];
  let respond: (c: Call) => unknown;

  const make = () => {
    const injector = Injector.create({
      providers: [
        { provide: DjangoApi, useClass: DjangoApi, deps: [] },
        { provide: DjangoData, useClass: DjangoData, deps: [] },
        { provide: DjangoCollection, useClass: DjangoCollection, deps: [] },
        { provide: DjangoDecks, useClass: DjangoDecks, deps: [] },
        { provide: DjangoWishlist, useClass: DjangoWishlist, deps: [] },
      ],
    });
    return { collection: injector.get(DjangoCollection), decks: injector.get(DjangoDecks), wishlist: injector.get(DjangoWishlist) };
  };

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(
      'tcgvault.django.session',
      JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3_600_000, user: { id: 'u', created_at: '', user_metadata: {}, app_metadata: {} } }),
    );
    (environment as { backupApiUrl?: string }).backupApiUrl = 'http://api.test';
    calls = [];
    respond = () => ({ results: [] });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const u = new URL(url);
      const call = { method: init.method ?? 'GET', path: u.pathname, query: u.searchParams, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined };
      calls.push(call);
      const json = respond(call);
      return { ok: true, status: json === null ? 204 : 200, json: async () => json };
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it('liest alle Seiten, bis eine kürzer als 1000 ist, nach id sortiert', async () => {
    const { collection } = make();
    const page = (n: number) => ({ results: Array.from({ length: n }, (_, i) => ({ id: String(i) })) });
    respond = (c) => (c.query.get('offset') === '0' ? page(1000) : page(3));
    const rows = await collection.fetchRows('g1');
    expect(rows).toHaveLength(1003);
    expect(calls.map((c) => c.query.get('offset'))).toEqual(['0', '1000']);
    expect(calls[0].path).toBe('/api/collection-cards/');
    expect(calls[0].query.get('game_id')).toBe('g1');
    expect(calls[0].query.get('ordering')).toBe('id');
  });

  it('Mengen mit/ohne oracle_id nutzen isnull-Filter', async () => {
    const { collection } = make();
    await collection.fetchQuantitiesWithoutOracle('g1');
    await collection.fetchQuantitiesWithOracle('g1');
    expect(calls[0].query.get('oracle_id__isnull')).toBe('true');
    expect(calls[1].query.get('oracle_id__isnull')).toBe('false');
  });

  it('teilt lange __in-Listen in Teilanfragen (gunicorn-Zeilenlimit) und führt die Treffer zusammen', async () => {
    const { collection } = make();
    respond = () => ({ results: [{ id: 'x', card_id: 'c', quantity: 1, foil: false }] });
    const ids = Array.from({ length: 95 }, (_, i) => `card-${i}`);
    const rows = await collection.fetchRowsByCardIds('g1', ids);
    expect(calls).toHaveLength(3); // 40 + 40 + 15
    expect(calls.map((c) => c.query.getAll('card_id__in').length)).toEqual([40, 40, 15]);
    expect(rows).toHaveLength(3);
  });

  it('addStack nutzt den atomaren /add/-Endpunkt und bildet merged/previous_quantity ab', async () => {
    const { collection } = make();
    const row = { game_id: 'g', card_id: 'c', quantity: 2, foil: false, condition: 'NM', finish: 'nonfoil', card_category: 'normal', language: 'de', oracle_id: null, set_code: null };
    respond = () => ({ row: { id: 'r1' }, merged: true, previous_quantity: 3 });
    expect(await collection.addStack(row)).toEqual({ rowId: 'r1', merged: true, previousQuantity: 3 });
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/api/collection-cards/add/' });
    expect((calls[0].body as { id: string }).id).toBeTruthy();
    respond = () => ({ row: { id: 'r2' }, merged: false, previous_quantity: null });
    expect(await collection.addStack(row)).toEqual({ rowId: 'r2', merged: false });
  });

  it('Löschen: einzeln, nach Karte und mehrere Zeilen (in Teilen) über where/', async () => {
    const { collection } = make();
    respond = () => null;
    await collection.deleteRow('r1');
    await collection.deleteByCard('g1', 'c1');
    await collection.deleteRows(Array.from({ length: 50 }, (_, i) => `id${i}`));
    expect(calls[0]).toMatchObject({ method: 'DELETE', path: '/api/collection-cards/r1/' });
    expect(calls[1]).toMatchObject({ method: 'DELETE', path: '/api/collection-cards/by-card/' });
    expect(calls[1].query.get('card_id')).toBe('c1');
    expect(calls.slice(2).map((c) => [c.path, c.query.getAll('id__in').length])).toEqual([['/api/collection-cards/where/', 40], ['/api/collection-cards/where/', 10]]);
  });

  it('Deck anlegen: PUT mit client-erzeugter id (idempotent), Karten per Bulk mit eigenen ids', async () => {
    const { decks } = make();
    respond = () => ({});
    const id = await decks.createDeck({ game_id: 'g', name: 'D', format: null, is_precon: false, all_cards_owned: false });
    expect(calls[0]).toMatchObject({ method: 'PUT', path: `/api/decks/${id}/` });
    await decks.insertDeckCards(id, [{ card_id: 'a', quantity: 2 }, { card_id: 'b', quantity: 1 }]);
    const items = calls[1].body as Array<{ id: string; deck_id: string }>;
    expect(calls[1]).toMatchObject({ method: 'POST', path: '/api/deck-cards/bulk/' });
    expect(items.map((i) => i.deck_id)).toEqual([id, id]);
    expect(new Set(items.map((i) => i.id)).size).toBe(2);
  });

  it('Decks neueste zuerst; Freigabe setzt is_assigned=false per Bulk auf die vollständigen Zeilen', async () => {
    const { decks } = make();
    respond = (c) =>
      c.path === '/api/decks/'
        ? { results: [{ id: 'old', created_at: '2026-01-01T00:00:00Z' }, { id: 'new', created_at: '2026-02-01T00:00:00Z' }] }
        : { results: [{ id: 'dc1', deck_id: 'd', card_id: 'c', quantity: 2, is_assigned: true }] };
    expect((await decks.fetchDecks('g')).map((d) => d.id)).toEqual(['new', 'old']);
    await decks.releaseAssignment('d', ['c']);
    expect(calls.at(-1)).toMatchObject({ method: 'POST', path: '/api/deck-cards/bulk/', body: [{ id: 'dc1', deck_id: 'd', card_id: 'c', quantity: 2, is_assigned: false }] });
  });

  it('Wunschliste: addOne erhöht serverseitig (add_quantity), upsert lässt quantity weg wenn nicht gesetzt', async () => {
    const { wishlist } = make();
    respond = () => ({});
    await wishlist.addOne({ game_id: 'g', card_id: 'c', priority: 2, notes: null });
    await wishlist.upsert({ game_id: 'g', card_id: 'c', priority: 3, notes: 'n' });
    expect(calls[0].body).toMatchObject({ add_quantity: 1, card_id: 'c' });
    expect(calls[1].body).toEqual({ game_id: 'g', card_id: 'c', priority: 3, notes: 'n' });
    expect(calls[1].path).toBe('/api/wishlist/upsert/');
  });
});
