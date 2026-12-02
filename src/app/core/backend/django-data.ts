import { Injectable, inject } from '@angular/core';

import type { CollectionCardRow } from '../../features/collection/collection.service';
import type { DeckCardRow, DeckRow } from '../../features/decks/deck.service';
import type { WishlistRow } from '../../features/wishlist/wishlist.service';
import { Game } from '../services/game.service';
import { AddStackResult, CollectionPort, DeckPort, GamesPort, NewCollectionRow, NewDeck, WishlistPort, WishlistWrite } from './data.port';
import { DjangoApi } from './django-api';

const PAGE = 1000;
const IN_CHUNK = 40; // gunicorn lehnt Request-Lines > 4094 Zeichen ab; 40 UUIDs bleiben deutlich darunter

type Params = Array<[string, string]>;

const qs = (params: Params) => (params.length ? '?' + new URLSearchParams(params).toString() : '');
const chunks = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Gemeinsame Helfer: seitenweises Lesen und `__in`-Listen in Teilanfragen. */
@Injectable({ providedIn: 'root' })
export class DjangoData {
  readonly api = inject(DjangoApi);

  /** Alle Zeilen einer Liste (nach id sortiert, damit Seiten sich nicht überlappen). */
  async list<T>(path: string, params: Params): Promise<T[]> {
    const all: T[] = [];
    for (let offset = 0; ; offset += PAGE) {
      const res = await this.api.request<{ results: T[] }>('GET', `${path}${qs([...params, ['ordering', 'id'], ['limit', String(PAGE)], ['offset', String(offset)]])}`);
      all.push(...res.results);
      if (res.results.length < PAGE) return all;
    }
  }

  /** Wie list, teilt aber eine lange `field__in`-Liste in mehrere Anfragen. */
  async listIn<T>(path: string, params: Params, field: string, values: string[]): Promise<T[]> {
    const out: T[] = [];
    for (const part of chunks(values, IN_CHUNK)) out.push(...(await this.list<T>(path, [...params, ...part.map((v): [string, string] => [`${field}__in`, v])])));
    return out;
  }

  newId(): string {
    return crypto.randomUUID();
  }
}

@Injectable({ providedIn: 'root' })
export class DjangoCollection extends CollectionPort {
  private readonly d = inject(DjangoData);
  private readonly path = '/api/collection-cards/';

  fetchRows(gameId: string) {
    return this.d.list<CollectionCardRow>(this.path, [['game_id', gameId]]);
  }

  fetchQuantitiesWithoutOracle(gameId: string) {
    return this.d.list<{ card_id: string; quantity: number }>(this.path, [['game_id', gameId], ['oracle_id__isnull', 'true']]);
  }

  fetchQuantitiesWithOracle(gameId: string) {
    return this.d.list<{ oracle_id: string; quantity: number }>(this.path, [['game_id', gameId], ['oracle_id__isnull', 'false']]);
  }

  fetchQuantitiesAllGames() {
    return this.d.list<{ game_id: string; quantity: number }>(this.path, []);
  }

  fetchRowsByCardIds(gameId: string, cardIds: string[]) {
    return this.d.listIn<{ id: string; card_id: string; quantity: number; foil: boolean }>(this.path, [['game_id', gameId]], 'card_id', cardIds);
  }

  async addStack(row: NewCollectionRow): Promise<AddStackResult> {
    const res = await this.d.api.request<{ row: { id: string }; merged: boolean; previous_quantity: number | null }>('POST', `${this.path}add/`, {
      body: { ...row, id: this.d.newId() },
    });
    return res.merged ? { rowId: res.row.id, merged: true, previousQuantity: res.previous_quantity as number } : { rowId: res.row.id, merged: false };
  }

  async updateRow(id: string, changes: { quantity?: number; foil?: boolean; language?: string }) {
    await this.d.api.request('PATCH', `${this.path}${id}/`, { body: changes });
  }

  async deleteRow(id: string) {
    await this.d.api.request('DELETE', `${this.path}${id}/`);
  }

  async deleteRows(ids: string[]) {
    for (const part of chunks(ids, IN_CHUNK)) {
      await this.d.api.request('DELETE', `${this.path}where/${qs(part.map((v): [string, string] => ['id__in', v]))}`);
    }
  }

  async deleteByCard(gameId: string, cardId: string) {
    await this.d.api.request('DELETE', `${this.path}by-card/${qs([['game_id', gameId], ['card_id', cardId]])}`);
  }
}

@Injectable({ providedIn: 'root' })
export class DjangoDecks extends DeckPort {
  private readonly d = inject(DjangoData);

  async fetchDecks(gameId: string) {
    const decks = await this.d.list<DeckRow>('/api/decks/', [['game_id', gameId]]);
    return decks.sort((a, b) => b.created_at.localeCompare(a.created_at)); // neueste zuerst (list sortiert nach id)
  }

  fetchDeckCards(deckIds: string[]) {
    return this.d.listIn<DeckCardRow>('/api/deck-cards/', [], 'deck_id', deckIds);
  }

  fetchDeckCardQuantities(deckId: string) {
    return this.d.list<{ card_id: string; quantity: number }>('/api/deck-cards/', [['deck_id', deckId]]);
  }

  async createDeck(deck: NewDeck) {
    const id = this.d.newId(); // vom Client erzeugt: PUT ist ein idempotenter Upsert, ein Wiederholen legt nichts doppelt an
    await this.d.api.request('PUT', `/api/decks/${id}/`, { body: deck });
    return id;
  }

  async insertDeckCards(deckId: string, cards: Array<{ card_id: string; quantity: number }>) {
    await this.d.api.request('POST', '/api/deck-cards/bulk/', { body: cards.map((card) => ({ id: this.d.newId(), deck_id: deckId, ...card })) });
  }

  async deleteDeck(deckId: string) {
    await this.d.api.request('DELETE', `/api/decks/${deckId}/`); // Karten per Cascade
  }

  async releaseAssignment(deckId: string, cardIds: string[]) {
    const rows = await this.d.listIn<DeckCardRow>('/api/deck-cards/', [['deck_id', deckId]], 'card_id', cardIds);
    if (rows.length === 0) return;
    await this.d.api.request('POST', '/api/deck-cards/bulk/', { body: rows.map((row) => ({ ...row, is_assigned: false })) });
  }
}

@Injectable({ providedIn: 'root' })
export class DjangoWishlist extends WishlistPort {
  private readonly d = inject(DjangoData);

  fetchRows(gameId: string) {
    return this.d.list<WishlistRow>('/api/wishlist/', [['game_id', gameId]]);
  }

  async fetchCardIds(gameId: string) {
    return (await this.d.list<{ card_id: string }>('/api/wishlist/', [['game_id', gameId]])).map((row) => row.card_id);
  }

  async addOne(row: Omit<WishlistWrite, 'quantity'>) {
    await this.d.api.request('POST', '/api/wishlist/upsert/', { body: { ...row, add_quantity: 1 } });
  }

  async upsert(row: WishlistWrite) {
    await this.d.api.request('POST', '/api/wishlist/upsert/', { body: row });
  }

  async remove(id: string) {
    await this.d.api.request('DELETE', `/api/wishlist/${id}/`);
  }
}

@Injectable({ providedIn: 'root' })
export class DjangoGames extends GamesPort {
  private readonly api = inject(DjangoApi);

  fetchGames() {
    return this.api.request<Game[]>('GET', '/api/games/');
  }
}
