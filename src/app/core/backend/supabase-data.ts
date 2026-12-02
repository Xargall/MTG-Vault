import { Injectable, inject } from '@angular/core';

import type { CollectionCardRow } from '../../features/collection/collection.service';
import type { DeckCardRow, DeckRow } from '../../features/decks/deck.service';
import type { WishlistRow } from '../../features/wishlist/wishlist.service';
import { Game } from '../services/game.service';
import { SupabaseService } from '../services/supabase.service';
import { AddStackResult, CollectionPort, DeckPort, GamesPort, NewCollectionRow, NewDeck, WishlistPort, WishlistWrite } from './data.port';

const PAGE = 1000;

/**
 * Läuft `query` mit wachsendem `.range()`, bis eine Seite kürzer als PAGE ist. `query` muss selbst ein stabiles
 * `.order('id')` setzen: ohne feste Reihenfolge kann ein Schreibzugriff zwischen zwei Seiten eine Zeile aus beiden Seiten fallen lassen.
 */
async function allPages<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const all: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw error;
    const page = data ?? [];
    all.push(...page);
    if (page.length < PAGE) return all;
  }
}

const userIdOf = (s: SupabaseService): string => {
  const id = s.session()?.user.id;
  if (!id) throw new Error('Nicht eingeloggt.');
  return id;
};

@Injectable({ providedIn: 'root' })
export class SupabaseCollection extends CollectionPort {
  private readonly supabase = inject(SupabaseService);
  private get db() {
    return this.supabase.client;
  }

  fetchRows(gameId: string) {
    return allPages<CollectionCardRow>((from, to) =>
      this.db.from('collection_cards').select('*').eq('game_id', gameId).order('id').range(from, to).returns<CollectionCardRow[]>(),
    );
  }

  fetchQuantitiesWithoutOracle(gameId: string) {
    return allPages<{ card_id: string; quantity: number }>((from, to) =>
      this.db
        .from('collection_cards')
        .select('card_id, quantity')
        .eq('game_id', gameId)
        .is('oracle_id', null)
        .order('id')
        .range(from, to)
        .returns<Array<{ card_id: string; quantity: number }>>(),
    );
  }

  fetchQuantitiesWithOracle(gameId: string) {
    return allPages<{ oracle_id: string; quantity: number }>((from, to) =>
      this.db
        .from('collection_cards')
        .select('oracle_id, quantity')
        .eq('game_id', gameId)
        .not('oracle_id', 'is', null)
        .order('id')
        .range(from, to)
        .returns<Array<{ oracle_id: string; quantity: number }>>(),
    );
  }

  fetchQuantitiesAllGames() {
    return allPages<{ game_id: string; quantity: number }>((from, to) =>
      this.db.from('collection_cards').select('game_id, quantity').order('id').range(from, to).returns<Array<{ game_id: string; quantity: number }>>(),
    );
  }

  async fetchRowsByCardIds(gameId: string, cardIds: string[]) {
    const { data, error } = await this.db
      .from('collection_cards')
      .select('id, card_id, quantity, foil')
      .eq('game_id', gameId)
      .in('card_id', cardIds)
      .returns<Array<{ id: string; card_id: string; quantity: number; foil: boolean }>>();
    if (error) throw error;
    return data ?? [];
  }

  async addStack(row: NewCollectionRow): Promise<AddStackResult> {
    // `.is()` statt `.eq()` bei null: PostgREST-`.eq()` trifft nie eine NULL-Spalte.
    let query = this.db
      .from('collection_cards')
      .select('id, quantity, oracle_id')
      .eq('game_id', row.game_id)
      .eq('card_id', row.card_id)
      .eq('foil', row.foil)
      .eq('finish', row.finish)
      .eq('language', row.language);
    query = row.set_code ? query.eq('set_code', row.set_code) : query.is('set_code', null);
    const { data: existing, error: selectError } = await query.maybeSingle<{ id: string; quantity: number; oracle_id: string | null }>();
    if (selectError) throw selectError;

    if (existing) {
      // oracle_id einer alten Zeile (vor dieser Spalte angelegt) wird beim nächsten Hinzufügen nachgetragen
      const { error } = await this.db
        .from('collection_cards')
        .update({ quantity: existing.quantity + row.quantity, oracle_id: existing.oracle_id ?? row.oracle_id })
        .eq('id', existing.id);
      if (error) throw error;
      return { rowId: existing.id, merged: true, previousQuantity: existing.quantity };
    }
    const { data, error } = await this.db
      .from('collection_cards')
      .insert({ user_id: userIdOf(this.supabase), ...row })
      .select('id')
      .single<{ id: string }>();
    if (error) throw error;
    return { rowId: data.id, merged: false };
  }

  async updateRow(id: string, changes: { quantity?: number; foil?: boolean; language?: string }) {
    const { error } = await this.db.from('collection_cards').update(changes).eq('id', id);
    if (error) throw error;
  }

  async deleteRow(id: string) {
    const { error } = await this.db.from('collection_cards').delete().eq('id', id);
    if (error) throw error;
  }

  async deleteRows(ids: string[]) {
    const { error } = await this.db.from('collection_cards').delete().in('id', ids);
    if (error) throw error;
  }

  async deleteByCard(gameId: string, cardId: string) {
    const { error } = await this.db.from('collection_cards').delete().eq('game_id', gameId).eq('card_id', cardId);
    if (error) throw error;
  }
}

@Injectable({ providedIn: 'root' })
export class SupabaseDecks extends DeckPort {
  private readonly supabase = inject(SupabaseService);
  private get db() {
    return this.supabase.client;
  }

  async fetchDecks(gameId: string) {
    const { data, error } = await this.db.from('decks').select('*').eq('game_id', gameId).order('created_at', { ascending: false }).returns<DeckRow[]>();
    if (error) throw error;
    return data ?? [];
  }

  fetchDeckCards(deckIds: string[]) {
    return allPages<DeckCardRow>((from, to) =>
      this.db.from('deck_cards').select('*').in('deck_id', deckIds).order('id').range(from, to).returns<DeckCardRow[]>(),
    );
  }

  async fetchDeckCardQuantities(deckId: string) {
    const { data, error } = await this.db
      .from('deck_cards')
      .select('card_id, quantity')
      .eq('deck_id', deckId)
      .returns<Array<{ card_id: string; quantity: number }>>();
    if (error) throw error;
    return data ?? [];
  }

  async createDeck(deck: NewDeck) {
    const { data, error } = await this.db
      .from('decks')
      .insert({ user_id: userIdOf(this.supabase), ...deck })
      .select('id')
      .single<{ id: string }>();
    if (error) throw error;
    return data.id;
  }

  async insertDeckCards(deckId: string, cards: Array<{ card_id: string; quantity: number }>) {
    const { error } = await this.db.from('deck_cards').insert(cards.map((card) => ({ deck_id: deckId, ...card })));
    if (error) throw error;
  }

  async deleteDeck(deckId: string) {
    const { error } = await this.db.from('decks').delete().eq('id', deckId);
    if (error) throw error;
  }

  async releaseAssignment(deckId: string, cardIds: string[]) {
    const { error } = await this.db.from('deck_cards').update({ is_assigned: false }).eq('deck_id', deckId).in('card_id', cardIds);
    if (error) throw error;
  }
}

@Injectable({ providedIn: 'root' })
export class SupabaseWishlist extends WishlistPort {
  private readonly supabase = inject(SupabaseService);
  private get db() {
    return this.supabase.client;
  }

  async fetchRows(gameId: string) {
    const { data, error } = await this.db.from('wishlist').select('*').eq('game_id', gameId).returns<WishlistRow[]>();
    if (error) throw error;
    return data ?? [];
  }

  async fetchCardIds(gameId: string) {
    const { data, error } = await this.db.from('wishlist').select('card_id').eq('game_id', gameId).returns<Array<{ card_id: string }>>();
    if (error) throw error;
    return (data ?? []).map((row) => row.card_id);
  }

  async addOne(row: Omit<WishlistWrite, 'quantity'>) {
    const userId = userIdOf(this.supabase);
    const { data: existing, error } = await this.db
      .from('wishlist')
      .select('quantity')
      .eq('user_id', userId)
      .eq('game_id', row.game_id)
      .eq('card_id', row.card_id)
      .maybeSingle<{ quantity: number }>();
    if (error) throw error;
    await this.upsert({ ...row, quantity: (existing?.quantity ?? 0) + 1 });
  }

  async upsert({ quantity, ...row }: WishlistWrite) {
    // Ohne quantity bleibt die Spalte beim Upsert unberührt (Priorität/Notizen-Update)
    const { error } = await this.db
      .from('wishlist')
      .upsert({ user_id: userIdOf(this.supabase), ...row, ...(quantity !== undefined ? { quantity } : {}) }, { onConflict: 'user_id,game_id,card_id' });
    if (error) throw error;
  }

  async remove(id: string) {
    const { error } = await this.db.from('wishlist').delete().eq('id', id);
    if (error) throw error;
  }
}

@Injectable({ providedIn: 'root' })
export class SupabaseGames extends GamesPort {
  private readonly supabase = inject(SupabaseService);

  async fetchGames() {
    const { data, error } = await this.supabase.client.from('games').select('id, slug, name').returns<Game[]>();
    if (error) throw error;
    return data ?? [];
  }
}
