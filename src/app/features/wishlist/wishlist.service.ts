import { Injectable, inject } from '@angular/core';

import { Card } from '../../core/models/card.model';
import { GameService } from '../../core/services/game.service';
import { BackupSyncService } from '../../core/services/backup-sync.service';
import { ActiveAuth, ActiveWishlist } from '../../core/backend';

export interface WishlistRow {
  id: string;
  user_id: string;
  game_id: string;
  card_id: string;
  priority: number;
  notes: string | null;
  quantity: number;
  created_at: string;
}

export interface WishlistEntry {
  row: WishlistRow;
  card: Card;
}

export interface UpsertWishlistInput {
  cardId: string;
  priority: number;
  notes: string | null;
  /** How many copies are needed - omit on a priority/notes-only update to leave the existing value untouched (upsert only writes columns it's given). Defaults to 1 for a fresh manual add. */
  quantity?: number;
}

@Injectable({ providedIn: 'root' })
export class WishlistService {
  private readonly port = inject(ActiveWishlist);
  private readonly auth = inject(ActiveAuth);
  private readonly backup = inject(BackupSyncService);
  private readonly gameService = inject(GameService);

  async getWishlist(): Promise<WishlistEntry[]> {
    await this.gameService.ready;
    const gameId = this.gameService.currentGameId();
    if (!gameId) return [];

    const data = await this.port.fetchRows(gameId);
    if (data.length === 0) return [];

    const cards = await this.gameService.cardApi().getCardsByIds(data.map((row) => row.card_id));
    const cardsById = new Map(cards.map((card) => [card.id, card]));

    return data
      .map((row) => {
        const card = cardsById.get(row.card_id);
        return card ? { row, card } : null;
      })
      .filter((entry): entry is WishlistEntry => entry !== null);
  }

  async getCardIds(): Promise<Set<string>> {
    await this.gameService.ready;
    const gameId = this.gameService.currentGameId();
    if (!gameId) return new Set();

    return new Set(await this.port.fetchCardIds(gameId));
  }

  /** Manual "add to wishlist" entry point (see AddWishlistDialog) - unlike upsertEntry, bumps quantity on top of whatever is already there instead of resetting it to 1, so adding the same card a second time is reflected as "2 wanted" rather than silently staying at 1. */
  async addEntry({ cardId, priority, notes }: Omit<UpsertWishlistInput, 'quantity'>): Promise<void> {
    await this.gameService.ready;
    const userId = this.auth.session()?.user.id;
    if (!userId) throw new Error('Nicht eingeloggt.');
    const gameId = this.gameService.currentGameId();
    if (!gameId) throw new Error('Kein aktives Spiel.');

    await this.port.addOne({ game_id: gameId, card_id: cardId, priority, notes });
    this.backup.syncScope('wishlist', { game_id: gameId, card_id: cardId });
  }

  async upsertEntry({ cardId, priority, notes, quantity }: UpsertWishlistInput): Promise<void> {
    await this.gameService.ready;
    const userId = this.auth.session()?.user.id;
    if (!userId) throw new Error('Nicht eingeloggt.');
    const gameId = this.gameService.currentGameId();
    if (!gameId) throw new Error('Kein aktives Spiel.');

    // quantity weglassen = vorhandene Menge nicht anfassen (reines Priorität/Notizen-Update, siehe Wishlist.updatePriority/saveNotes)
    await this.port.upsert({ game_id: gameId, card_id: cardId, priority, notes, ...(quantity !== undefined ? { quantity } : {}) });
    // Der Upsert liefert keine Row-ID zurück -> per natürlichem Schlüssel abgleichen.
    this.backup.syncScope('wishlist', { game_id: gameId, card_id: cardId });
  }

  async upsertMany(inputs: UpsertWishlistInput[]): Promise<void> {
    await Promise.all(inputs.map((input) => this.upsertEntry(input)));
  }

  async removeEntry(id: string): Promise<void> {
    await this.port.remove(id);
    this.backup.syncIds('wishlist', [id]);
  }
}
