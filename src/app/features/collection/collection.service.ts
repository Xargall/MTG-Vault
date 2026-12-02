import { Injectable, inject } from '@angular/core';

import { DEFAULT_CARD_LANGUAGE } from '../../core/constants/card-languages';
import { Card } from '../../core/models/card.model';
import { GameService } from '../../core/services/game.service';
import { BackupSyncService } from '../../core/services/backup-sync.service';
import { ActiveAuth, ActiveCollection } from '../../core/backend';
import { YugiohApiService } from '../../core/services/yugioh-api.service';

export interface CollectionCardRow {
  id: string;
  user_id: string;
  game_id: string;
  card_id: string;
  quantity: number;
  foil: boolean;
  // 'nonfoil' | 'foil' | 'halo' | 'etched' - independent of the `foil`
  // boolean above (kept as-is for the existing foil toggle/pricing), added
  // specifically so a halo-finish scan isn't misrepresented as a plain foil.
  finish: string;
  // 'normal' | 'token' | 'special' - drives the collection's "✨ Specials"
  // bucket (see card-category-stats.ts); set at add-time from the scanner's
  // parsed collector-number flags, not recomputed from the card afterward.
  card_category: string;
  condition: string;
  // Printed language of this physical copy (see card-languages.ts) - purely
  // collection metadata, unrelated to the app's own UI language. Part of the
  // same-card/foil/finish dedup key (see 023_collection_language.sql), so a
  // German and an English copy of the same card/foil/finish stack separately.
  language: string;
  created_at: string;
  // Scryfall's oracle_id, mirrored from the card at add-time - null for rows
  // added before this column existed, and always null for Yu-Gi-Oh/Pokémon
  // (see card.model.ts). Used to recognize a different printing of the same
  // card as a deck substitute (see deck-stats.ts).
  oracle_id: string | null;
  // The specific printing's set_code (e.g. "TN19-EN007"), Yu-Gi-Oh!-only -
  // see 040_collection_set_code.sql's doc for why this exists at all (its
  // card_id alone can't tell two different real printings of the same card
  // apart, unlike MTG where every printing already has its own card_id).
  // Null for every MTG/Pokémon row and for any Yu-Gi-Oh! row added without a
  // specifically-known printing (e.g. a deck grant, not a scan/exact-code
  // search) - same "unknown, fall back to the card's generic value"
  // handling as the card having no printCode of its own.
  set_code: string | null;
}

export interface CollectionEntry {
  row: CollectionCardRow;
  card: Card;
}

export interface AddCardInput {
  cardId: string;
  quantity: number;
  foil: boolean;
  condition: string;
  finish?: string;
  cardCategory?: string;
  language?: string;
  oracleId?: string | null;
  /** The specific printing's set_code (Yu-Gi-Oh! only) - see CollectionCardRow.set_code's doc. */
  setCode?: string | null;
}

// Discriminated on `merged` so undoAdd() can't be called with a
// previousQuantity-less merged result - see Scanner's "delete last scan".
export type AddCardResult =
  | { rowId: string; merged: true; previousQuantity: number }
  | { rowId: string; merged: false };

// Discriminated on `status` so a caller can't read `result` off a rejected
// outcome or `error` off a fulfilled one. One entry per input, same order -
// see addCards' own doc on why this isn't just a thrown error.
export type AddCardOutcome =
  | { input: AddCardInput; status: 'fulfilled'; result: AddCardResult }
  | { input: AddCardInput; status: 'rejected'; error: unknown };

@Injectable({ providedIn: 'root' })
export class CollectionService {
  private readonly port = inject(ActiveCollection);
  private readonly auth = inject(ActiveAuth);
  private readonly backup = inject(BackupSyncService);
  private readonly gameService = inject(GameService);
  // Injected directly (not through GameService.cardApi()'s generic
  // CardApiService interface) since resolving a row's own set_code is a
  // Yu-Gi-Oh!-specific concept (see CollectionCardRow.set_code's doc) with
  // no equivalent for MTG (whose card_id is already per-printing) or
  // Pokémon (no print-code concept at all yet) - adding a no-op method to
  // every other game's service just to keep this fully game-agnostic would
  // be speculative generality for a need only one of the three games has.
  private readonly yugiohApi = inject(YugiohApiService);

  async getCollectionWithCardData(): Promise<CollectionEntry[]> {
    await this.gameService.ready;
    const gameId = this.gameService.currentGameId();
    if (!gameId) return [];

    const data = await this.port.fetchRows(gameId);

    if (data.length === 0) return [];

    const cards = await this.gameService.cardApi().getCardsByIds(data.map((row) => row.card_id));
    const cardsById = new Map(cards.map((card) => [card.id, card]));

    // Every lookup failing at once (e.g. Scryfall down and the local bulk
    // cache wasn't warm either - see MtgApiService.getCardsByIds) would
    // otherwise map to an empty array below, indistinguishable to every
    // caller (see hasCards in DashboardComponent) from a genuinely empty
    // collection - surfaced as a real error instead of a misleading "add
    // your first card" empty state. A partial failure is left alone; it
    // already degrades gracefully by just omitting the unresolved rows.
    if (data.length > 0 && cardsById.size === 0) {
      throw new Error('Kartendaten konnten nicht geladen werden. Bitte versuche es erneut.');
    }

    // Yu-Gi-Oh! rows with a known set_code (see CollectionCardRow.set_code's
    // doc) need their OWN set/rarity, not the shared card_id's generic one -
    // without this, every row re-fetched here would revert right back to
    // the same wrong/generic display the set_code column exists to fix in
    // the first place. Batched once across every distinct code in this
    // collection rather than per row.
    const setCodes = [...new Set(data.map((row) => row.set_code).filter((code): code is string => !!code))];
    const setInfoByCode =
      setCodes.length > 0 ? await this.yugiohApi.getSetInfoForCodes(setCodes) : new Map<string, { setName: string | null; rarity: string | null }>();

    return data
      .map((row) => {
        const card = cardsById.get(row.card_id);
        if (!card) return null;
        const printInfo = row.set_code ? setInfoByCode.get(row.set_code) : undefined;
        if (!printInfo) return { row, card };
        return { row, card: { ...card, setName: printInfo.setName ?? card.setName, rarity: printInfo.rarity ?? card.rarity } };
      })
      .filter((entry): entry is CollectionEntry => entry !== null);
  }

  /** Keyed by exact card_id, but only from rows with no recorded oracle_id - a row that has one is already covered by getQuantitiesByOracleId below, so leaving it out here keeps the two maps disjoint (see deck-stats.ts's getOwnedQuantity, which sums both). Used to include every row regardless of oracle_id, so a card whose exact printing was already owned got counted twice - live-confirmed as wrong "available" counts feeding both grantMissingCards' grant amounts and deleteDeck's release amounts. */
  async getQuantitiesByCardId(): Promise<Map<string, number>> {
    await this.gameService.ready;
    const gameId = this.gameService.currentGameId();
    if (!gameId) return new Map();

    const data = await this.port.fetchQuantitiesWithoutOracle(gameId);

    const totals = new Map<string, number>();
    for (const row of data) {
      totals.set(row.card_id, (totals.get(row.card_id) ?? 0) + row.quantity);
    }
    return totals;
  }

  /** Same as getQuantitiesByCardId, keyed by oracle_id instead - rows added before that column existed (oracle_id null) are simply excluded, not bucketed under a fake key. Callers combine this with the card_id-keyed map so a legacy row still matches by its exact print. */
  async getQuantitiesByOracleId(): Promise<Map<string, number>> {
    await this.gameService.ready;
    const gameId = this.gameService.currentGameId();
    if (!gameId) return new Map();

    const data = await this.port.fetchQuantitiesWithOracle(gameId);

    const totals = new Map<string, number>();
    for (const row of data) {
      totals.set(row.oracle_id, (totals.get(row.oracle_id) ?? 0) + row.quantity);
    }
    return totals;
  }

  /** Card totals across every game at once (not scoped to the currently active game) - used by the game-selection screen to show "X Karten in Sammlung" per tile. */
  async getQuantityTotalsByGame(): Promise<Map<string, number>> {
    const data = await this.port.fetchQuantitiesAllGames();

    const totals = new Map<string, number>();
    for (const row of data) {
      totals.set(row.game_id, (totals.get(row.game_id) ?? 0) + row.quantity);
    }
    return totals;
  }

  async addCard(input: AddCardInput): Promise<AddCardResult> {
    return this.upsertOne(input);
  }

  /**
   * One upsertOne() call per input, run concurrently, but never all-or-
   * nothing the way a plain Promise.all used to make it: if even one card
   * in the batch fails (dropped connection, timeout), Promise.all rejects
   * the whole thing while every card that already succeeded has already
   * been written - the caller's only option was to retry the *entire*
   * batch, which re-sent the already-written cards too and (since
   * upsertOne() adds onto an existing row rather than replacing it) doubled
   * their quantity. Reporting one outcome per input instead lets a caller
   * (see AddCardDialog.commitAll()) re-stage only the ones that actually
   * failed.
   */
  async addCards(inputs: AddCardInput[]): Promise<AddCardOutcome[]> {
    const settled = await Promise.allSettled(inputs.map((input) => this.upsertOne(input)));
    return settled.map((outcome, index) =>
      outcome.status === 'fulfilled'
        ? { input: inputs[index], status: 'fulfilled', result: outcome.value }
        : { input: inputs[index], status: 'rejected', error: outcome.reason },
    );
  }

  /** All-or-nothing convenience over addCards() for callers with no stage-and-retry UI of their own (deck grants, demo seeding) - same "throw on the first failure" behavior addCards() itself used to have, before it started reporting partial results instead of throwing. */
  async addCardsOrThrow(inputs: AddCardInput[]): Promise<void> {
    const outcomes = await this.addCards(inputs);
    const failed = outcomes.find((outcome) => outcome.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.error;
  }

  private async upsertOne({
    cardId,
    quantity,
    foil,
    condition,
    finish = 'nonfoil',
    cardCategory = 'normal',
    language = DEFAULT_CARD_LANGUAGE,
    oracleId = null,
    setCode = null,
  }: AddCardInput): Promise<AddCardResult> {
    await this.gameService.ready;
    const userId = this.auth.session()?.user.id;
    if (!userId) throw new Error('Nicht eingeloggt.');
    const gameId = this.gameService.currentGameId();
    if (!gameId) throw new Error('Kein aktives Spiel.');

    // `finish`/`language`/`set_code` gehören zum Stapel-Schlüssel (siehe CollectionCardRow.set_code): ein Halo- oder deutsches
    // Exemplar stapelt getrennt von einem englischen Nonfoil derselben card_id. Der Adapter macht das atomar.
    const result = await this.port.addStack({
      game_id: gameId,
      card_id: cardId,
      quantity,
      foil,
      condition,
      finish,
      card_category: cardCategory,
      language,
      oracle_id: oracleId,
      set_code: setCode,
    });
    this.backup.syncIds('collection_cards', [result.rowId]);
    return result;
  }

  /** Reverses one addCard() call - deletes the row if it created a fresh stack, or decrements it back to its pre-add quantity if it merged into an existing one (never just deletes that row, which would also wipe out the copies that were already there). */
  async undoAdd(result: AddCardResult): Promise<void> {
    if (result.merged) {
      await this.updateEntry(result.rowId, { quantity: result.previousQuantity });
    } else {
      await this.deleteEntry(result.rowId);
    }
  }

  /** Deletes one specific collection row (a single card/foil/condition stack), unlike removeCard() which drops every row for that card. */
  async deleteEntry(rowId: string): Promise<void> {
    await this.port.deleteRow(rowId);
    this.backup.syncIds('collection_cards', [rowId]);
  }

  /** Manual correction of one collection row's own quantity/foil/language (see CardDetailDialog's edit form) - unlike addCards/reduceQuantities, sets these fields directly rather than incrementing/decrementing them. */
  async updateEntry(rowId: string, changes: { quantity?: number; foil?: boolean; language?: string }): Promise<void> {
    await this.port.updateRow(rowId, changes);
    this.backup.syncIds('collection_cards', [rowId]);
  }

  async removeCard(cardId: string): Promise<void> {
    await this.gameService.ready;
    const gameId = this.gameService.currentGameId();
    if (!gameId) return;

    await this.port.deleteByCard(gameId, cardId);
    this.backup.syncScope('collection_cards', { game_id: gameId, card_id: cardId });
  }

  /**
   * Reverses a prior addCards grant (see DeckService.deleteDeck) - takes
   * `quantity` copies of each card back out of the collection, never below
   * what's actually there. A card_id can be stacked across several rows
   * (foil/finish variants); the nonfoil stack is drained first since that's
   * what deck grants always add to.
   *
   * Fetches every relevant row for every card in ONE query instead of one
   * query per card, and deletes every fully-drained row in one batched
   * `.in()` call - a 100-card deck used to cost up to one select plus one
   * write *per card*, which is noticeably slow (several seconds) even
   * though it isn't wrong. Only a row left with leftover quantity still
   * needs its own `.update()` (each needs a different new quantity, which a
   * single Supabase call can't express per-row without raw SQL) - but
   * that's at most one row per card, not every row.
   */
  async reduceQuantities(cards: Array<{ cardId: string; quantity: number }>): Promise<void> {
    await this.gameService.ready;
    const gameId = this.gameService.currentGameId();
    if (!gameId) return;

    const wanted = cards.filter(({ quantity }) => quantity > 0);
    if (wanted.length === 0) return;
    const cardIds = [...new Set(wanted.map(({ cardId }) => cardId))];

    const rows = await this.port.fetchRowsByCardIds(gameId, cardIds);
    if (rows.length === 0) return;

    const rowsByCardId = new Map<string, Array<{ id: string; quantity: number; foil: boolean }>>();
    for (const row of rows) {
      const list = rowsByCardId.get(row.card_id);
      if (list) list.push(row);
      else rowsByCardId.set(row.card_id, [row]);
    }

    const toDelete: string[] = [];
    const toUpdate: Array<{ id: string; quantity: number }> = [];
    for (const { cardId, quantity } of wanted) {
      let remaining = quantity;
      const ordered = [...(rowsByCardId.get(cardId) ?? [])].sort((a, b) => Number(a.foil) - Number(b.foil));
      for (const row of ordered) {
        if (remaining <= 0) break;
        const take = Math.min(remaining, row.quantity);
        remaining -= take;
        if (take === row.quantity) toDelete.push(row.id);
        else toUpdate.push({ id: row.id, quantity: row.quantity - take });
      }
    }

    // finally: auch ein halb durchgelaufener Batch soll im Backup landen (der Abgleich liest, was wirklich in Supabase steht).
    try {
      if (toDelete.length > 0) {
        await this.port.deleteRows(toDelete);
      }
      // Each targets a distinct row id, so there's nothing to serialize for -
      // running them concurrently instead of one at a time is what actually
      // delivers the "batch the writes" win this rewrite is for; a plain
      // sequential loop here would still cost one round trip per partially-
      // drained row, same as before.
      await Promise.all(
        toUpdate.map(({ id, quantity }) => this.port.updateRow(id, { quantity })),
      );
    } finally {
      this.backup.syncIds('collection_cards', [...toDelete, ...toUpdate.map(({ id }) => id)]);
    }
  }
}
