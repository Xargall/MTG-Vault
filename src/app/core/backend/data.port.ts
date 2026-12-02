import type { CollectionCardRow } from '../../features/collection/collection.service';
import type { DeckCardRow, DeckRow } from '../../features/decks/deck.service';
import type { WishlistRow } from '../../features/wishlist/wishlist.service';
import type { Game } from '../services/game.service';

/**
 * Nutzerdaten-Zugriff, unabhängig vom Backend (Supabase/PostgREST oder eigenes Django, siehe environment.backend).
 * Die Ports sind nach Absicht benannt, nicht nach Tabellen: die Adapter entscheiden, wie sie das atomar und effizient lösen.
 * Der Nutzer ergibt sich immer aus der Sitzung - nie als Parameter.
 */

export interface NewCollectionRow {
  game_id: string;
  card_id: string;
  quantity: number;
  foil: boolean;
  condition: string;
  finish: string;
  card_category: string;
  language: string;
  oracle_id: string | null;
  set_code: string | null;
}

export type AddStackResult = { rowId: string; merged: false } | { rowId: string; merged: true; previousQuantity: number };

export abstract class CollectionPort {
  abstract fetchRows(gameId: string): Promise<CollectionCardRow[]>;
  /** Mengen je card_id, nur Zeilen ohne oracle_id. */
  abstract fetchQuantitiesWithoutOracle(gameId: string): Promise<Array<{ card_id: string; quantity: number }>>;
  abstract fetchQuantitiesWithOracle(gameId: string): Promise<Array<{ oracle_id: string; quantity: number }>>;
  /** Alle Spiele zusammen (für die Spielauswahl). */
  abstract fetchQuantitiesAllGames(): Promise<Array<{ game_id: string; quantity: number }>>;
  abstract fetchRowsByCardIds(gameId: string, cardIds: string[]): Promise<Array<{ id: string; card_id: string; quantity: number; foil: boolean }>>;
  /** Gleicher Stapel (Spiel, Karte, foil, finish, Sprache, set_code) wird erhöht, sonst neu angelegt - atomar. */
  abstract addStack(row: NewCollectionRow): Promise<AddStackResult>;
  abstract updateRow(id: string, changes: { quantity?: number; foil?: boolean; language?: string }): Promise<void>;
  abstract deleteRow(id: string): Promise<void>;
  abstract deleteRows(ids: string[]): Promise<void>;
  abstract deleteByCard(gameId: string, cardId: string): Promise<void>;
}

export interface NewDeck {
  game_id: string;
  name: string;
  format: string | null;
  is_precon: boolean;
  all_cards_owned: boolean;
  release_date?: string | null;
  mtgjson_file_name?: string | null;
  commander_card_id?: string | null;
}

export abstract class DeckPort {
  abstract fetchDecks(gameId: string): Promise<DeckRow[]>;
  abstract fetchDeckCards(deckIds: string[]): Promise<DeckCardRow[]>;
  abstract fetchDeckCardQuantities(deckId: string): Promise<Array<{ card_id: string; quantity: number }>>;
  /** Legt das Deck an und gibt seine id zurück. */
  abstract createDeck(deck: NewDeck): Promise<string>;
  abstract insertDeckCards(deckId: string, cards: Array<{ card_id: string; quantity: number }>): Promise<void>;
  /** Löscht das Deck samt seiner Karten. */
  abstract deleteDeck(deckId: string): Promise<void>;
  abstract releaseAssignment(deckId: string, cardIds: string[]): Promise<void>;
}

export interface WishlistWrite {
  game_id: string;
  card_id: string;
  priority: number;
  notes: string | null;
  /** Weggelassen = vorhandene Menge unverändert lassen (bei neuem Eintrag 1). */
  quantity?: number;
}

export abstract class WishlistPort {
  abstract fetchRows(gameId: string): Promise<WishlistRow[]>;
  abstract fetchCardIds(gameId: string): Promise<string[]>;
  /** Wie upsert, erhöht die vorhandene Menge aber um 1 (bei neuem Eintrag 1). */
  abstract addOne(row: Omit<WishlistWrite, 'quantity'>): Promise<void>;
  abstract upsert(row: WishlistWrite): Promise<void>;
  abstract remove(id: string): Promise<void>;
}

export abstract class GamesPort {
  abstract fetchGames(): Promise<Game[]>;
}
