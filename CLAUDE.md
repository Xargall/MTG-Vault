# MTG Vault → TCG Collector — CLAUDE.md

**Language rule: everything in this repo (commits, README, docs, code comments, test names) is written in English.** User-facing UI text stays localized through ngx-translate (de/en) and the help lexicon data (`LocalizedText`).

## Project description

Universal TCG collector as an Angular PWA.
Manages card collections from several trading card games.
Motivation: full control over features, filtering and the card limit (no paywall).

## Supported games

| Game                 | Slug     | API           | Status                                                                                |
| -------------------- | -------- | ------------- | ------------------------------------------------------------------------------------- |
| Magic: The Gathering | mtg      | Scryfall      | active                                                                                |
| Yu-Gi-Oh!            | yugioh   | YGOPRODeck    | active                                                                                |
| Pokémon              | pokemon  | pokemontcg.io | prepared                                                                              |
| One Piece Card Game  | onepiece | optcgapi.com  | paused — plan done, not started (`~/.claude/plans/quirky-twirling-toast.md`)          |

## Tech stack

- **Angular PWA** (add to home screen, offline-capable)
- **Supabase** (database, auth, realtime sync) — still the leading backend in the released app
- **Own Django/DRF backend** (`~/Dokumente/Projects/BackEnd/mtg-vault-backend`, own repo) — warm backup and future primary system, see "Backend ports" below
- **Scryfall API** (MTG card data, images, prices — free)
- **YGOPRODeck API** (Yu-Gi-Oh card data, images, prices — free)
- **MTGJSON** (MTG preconstructed decks — free)
- **EDHREC** (MTG community decklists via json.edhrec.com — unofficial)
- **YGOPRODeck deck browser** (Yu-Gi-Oh community/tournament decklists via ygoprodeck.com/api/decks/getDecks.php — unofficial, same pattern as EDHREC)
- **Anthropic API / Claude** (AI deck suggestions)

## Supabase schema

```sql
games
  id, name, slug ('mtg' | 'yugioh' | 'pokemon')

collection_cards
  user_id, game_id, card_id, quantity, foil, condition

decks
  user_id, game_id, name, format, is_precon

deck_cards
  deck_id, card_id, quantity

wishlist
  user_id, game_id, card_id, priority, notes
```

**Setup (2026-10-29):** `supabase/schema.sql` is the consolidated end state of all 41 files under `supabase/sql/` in one script — for a fresh Supabase project that one script is enough instead of running all 41 in order. The running production DB has already applied the 41 files and does not need `schema.sql`; the individual `supabase/sql/*.sql` files stay unchanged as a historical log (each with its own rationale), not deleted. `schema.sql` was tested live against a fresh Postgres container (Docker, with stub schemas for `auth`/`vault`/`storage`/`cron`) — runs through without errors. Two things in it are not recorded in any of the 41 files because they were evidently created directly in Supabase Studio: the `games` table itself and the `game_id` column on `collection_cards`/`decks`/`wishlist` (plus `wishlist.quantity`) — reconstructed from the real TypeScript row interfaces (`CollectionCardRow`/`DeckRow`/`WishlistRow`) and a live query of the running `games` table.

## Architecture

### GameService

- Holds the currently active game as a signal
- Provides the matching CardApiService depending on the active game
- All Supabase queries filter by game_id

### CardApiService interface

Common methods every API implementation provides:

- searchCards(query: string)
- getCard(id: string)
- getPrints(name: string)

### Implementations

- MtgApiService → Scryfall
- YugiohApiService → YGOPRODeck
- PokemonApiService → pokemontcg.io (prepared, not active yet)

### Backend ports (Django backend, released as v2.0.0)

`src/app/core/backend/` puts the user-data access behind ports with two adapters each, selected by `environment.backend` (`'supabase'` default | `'django'`, see `isDjangoBackend()`):

- `AuthPort` (`ActiveAuth`): `supabase-auth.ts` = original behavior, `django-auth.ts` + `django-api.ts` = own session against the Django backend (tokens in localStorage, refresh 1 min before expiry, tab-safe via Web Lock because rotating refresh tokens revoke the chain when used twice).
- `CollectionPort`/`DeckPort`/`WishlistPort`/`GamesPort` (`ActiveCollection` etc., `data.port.ts`): `supabase-data.ts` = original PostgREST behavior, `django-data.ts` = the Django API. Ports are named by intent, not by table (`addStack` is atomic server-side in Django).
- `FunctionsPort` (`ActiveFunctions`, `functions.ts`): the 6 proxy calls (edge functions in Supabase mode, `/api/proxy/*` in Django mode) plus user secrets and the Scryfall proxy base.
- In Django mode `SupabaseService.client` gets a `mirrorFetch` that translates PostgREST reads of the card mirror tables to Django (no request to Supabase at all).
- **Dual-write + read failover while Supabase leads:** `BackupSyncService` mirrors writes to Django when `environment.backupApiUrl` is set (fire-and-forget + persistent retry queue); `backup-failover.ts` answers reads from Django when Supabase is unreachable. Both are off when `backupApiUrl` is empty.
- Callers inject the `Active*` tokens, never an adapter directly.
- Open: flip the failover direction, switch-over (14e). Details and phase log: the backend repo's `CLAUDE.md` and `docs/PLAN.md`.

**Dev branch only:** `AuthService.isGuest` is `computed(() => false)` on `dev` so guest sessions can use every feature while testing. It must be restored to `computed(() => this.session()?.user.is_anonymous === true)` on every merge to `master` (a push to `master` triggers the automatic FTP deploy). Bump the version on release.

## App areas (navigation)

1. **Collection** — overview of your own cards
2. **Card search** — find cards and add them to the collection
3. **Decks** — load precons, build your own decks, community deck recommendations (MTG complete; Yu-Gi-Oh! as well — see Decks (Yu-Gi-Oh!) below; Pokémon still open)

## Feature details

### Collection overview

- Donut chart: segments depending on the active game
- 2-column category grid, most expensive card as hero artwork
- Click on a category → filtered card view
- Grid / list toggle
- **Card details (`CardDetailDialog`):** quantity/foil/language of an already owned card are editable in place (no separate edit mode). Since 2026-10-29 the quantity saves automatically: stepper clicks and typing in the quantity field trigger a `saveEdit()` after 700ms of quiet (`QUANTITY_AUTOSAVE_DEBOUNCE_MS`) — so the quantity shows **no** Save/Discard anymore, only a briefly appearing green checkmark (`quantityJustSaved`, disappears after 2s or immediately on the next quantity change). Foil/language stay with the explicit Save/Discard pair (`dirty` now checks only those two, no longer the quantity). Closing the dialog before the debounce time has elapsed discards the pending autosave (`ngOnDestroy`) instead of saving in the background anyway — same lesson as the add-card dialog bug (closing must never trigger a save/submit itself).

**MTG categories:** White, Blue, Black, Red, Green, Multicolor, Colorless
**Yu-Gi-Oh categories:** FIRE, WATER, EARTH, WIND, LIGHT, DARK

### Card search

- Autocomplete from 2-3 characters (depending on the API)
- Adding a card: quantity, foil (MTG only), condition
- **Multi-add (2026-10-29):** `AddCardDialog` no longer closes after every single card. "Add to list" only remembers the configured card locally (`pendingItems` signal, removable again in the list via "×", fully clearable via "Clear list"); only the explicit "Add all" button sends the whole stack as one `CollectionService.addCards()` batch to Supabase (with protection against double submission by a too-fast double click). Closing the dialog (header ✕, Escape, backdrop) deliberately does **not** commit automatically anymore — originally it did, but together with a since-fixed sessionStorage timing bug it led live to doubled quantities in the collection (the same stack was submitted again on the next open). `pendingItems` is additionally mirrored per game into `sessionStorage` (`addCard.pendingItems.<slug>`, synchronously on every change, not via `effect()`): if the browser discards the (minimized/inactive background) tab under memory pressure and reloads it when switching back — observed live, see the comment on it in `scanner.ts` about the same behavior during camera scan — the app JS instance is completely new, but the list reappears on the next open of the dialog, without having been committed.
- **Bare set code without a card number (2026-10-29):** MTG had allowed this for a while (e.g. "EMN" shows the complete set via `MtgApiService.getCardsBySetCode`). Yu-Gi-Oh! now too: a code without hyphen/number (e.g. "AMDE") lists, via `YugiohApiService.getCardsBySetCodePrefix`, every print with that `ygoprodeck_print_codes` prefix, not just the exact print code (`AMDE-DE033`) that `YUGIOH_PRINT_CODE_PATTERN` already resolved directly before.
- **Gaps in `ygoprodeck_print_codes` fixed (2026-10-29):** Reported live on the set `HAC1` (Hidden Arsenal: Chapter 1) — print codes of heavily reprinted cards like Dark Magician (`HAC1-EN002`) or Barrel Dragon (`HAC1-EN006`) were missing completely. Cause: YGOPRODeck's own `cardinfo.php?misc=yes`/`?name=` responses return an incomplete `card_sets` array for such cards (compared live, also directly at YGOPRODeck, not just in our mirror) — only `cardinfo.php?cardset=<set name>` has the complete list live. Since then `scripts/sync-ygoprodeck-cards.mjs` no longer builds `ygoprodeck_print_codes` from the `misc=yes` dump but iterates all ~1035 sets via `cardsets.php` + `cardinfo.php?cardset=` individually (with pacing/retry, about 7-10 minutes runtime) — `ygoprodeck_cards` (the denormalized main card table) still comes from the one `misc=yes` request, since its fields (name, image, ATK/DEF, "representative" set) are not affected by it.
  - **Follow-up fix, same day:** The first production run of this fix partly failed — `23503`/foreign key error on `ygoprodeck_print_codes_card_id_fkey`, because individual card IDs (e.g. `46986421`, a Duel Terminal parallel rare variant of Dark Magician of its own) are missing completely from the `misc=yes` dump but show up in the set responses with full card data — a Postgres batch insert discards the **whole** 500 batch in that case, not just the one row. `fetchAllPrintCodeRows` now additionally collects such cards during the same set pass (`extraCardRows`, no extra requests needed since the set response already delivers the full fields) and `main()` writes them to `ygoprodeck_cards` before the print codes — the foreign key check stays in place instead of being weakened.
- Phase 2: camera scan via Tesseract.js OCR

### Decks (MTG)

- Precon decks via MTGJSON
- Community decks via EDHREC average decklists
- Deck match: % of cards already in the collection
- Missing cards → wishlist
- AI deck suggestion via Anthropic API

### Decks (Yu-Gi-Oh!)

Same experience as for MTG, two sources:

- **Precons**: structure/starter decks via YGOPRODeck's `cardinfo.php?cardset=...` (`YugiohPreconService`/`YugiohPreconIndexService`, ~85 decks, fully indexed in the background) — together with MTG's precon index it feeds the same "Almost complete" recommendation strip on the main decks page (`decks.ts`/`decks.html`, ≥75% collection match).
- **Community/tournament decks** (added 2026-10-28, counterpart to MTG's Moxfield/MTGO dialog): own dialog `YgoDeckRecommendationsDialog` (`src/app/features/decks/ygo-deck-recommendations/`), button "Community decks" on the decks page. The source is YGOPRODeck's own, undocumented deck browser JSON API `ygoprodeck.com/api/decks/getDecks.php?_sft_category=...` (verified live via a browser network capture, 2026-10-28) — it already delivers the complete card list per deck, zoned into Main/Extra/Side, in one call, no scraping of individual deck pages needed. Fetched via the edge function `supabase/functions/ygoprodeck-decks-proxy` (category allowlist, parses `main_deck`/`extra_deck`/`side_deck` server-side into `{cardId, quantity}[]`) and the client service `src/app/core/services/ygoprodeck-decks.service.ts` (`YGO_DECK_CATEGORIES`, caching/pacing modeled on Moxfield). **18 categories** (2026-10-28 extended from 6 to 16 after a live comparison of the full `filter-format` select showed that YGOPRODeck covers considerably more than originally indexed, then to 18 because Anime/Fun-Casual were taken back in at explicit request): Tournament Meta (TCG/OCG/Worlds/Genesys), Meta Decks, Non-Meta/Rogue, Theorycrafting, Master Duel Decks, Genesys Decks (community), Speed Duel Decks, the retro formats GOAT/Edison/Domain/Trinity/Worlds Format, World Championship Decks (Konami's video game series), as well as Anime Decks and Fun/Casual Decks. Still deliberately excluded: `Tournament Meta Decks (Genesys OCG)` (0 hits live), the regional OCG variants (China/Asian-English) and `common charity decks`.
- **Matching**: YGO cards are already identified exactly by `card_id` (no name fuzzy search, no oracle/print substitution concept like for MTG needed) — for that the new generic function `splitExactDeckByAvailability` in `deck-stats.ts` (deliberately named game-neutral, not YGO-specific, since it is reusable later for Pokémon precons as well), building on the already existing generic primitives `buildOwnedMap`/`getAvailabilityMatch`/`buildAssignedElsewhereMaps`.
- Status (2026-10-28): edge function is deployed live and verified via curl (delivers real decks with correctly counted cards), `tsc`/`ng build` run without errors. **No live test in the browser yet** (start the app, choose YGO, open the button, choose a category, check adding a deck). Plan document: `~/.claude/plans/virtual-spinning-flame.md`.

### Wishlist

- Remember missing cards (priority, notes)
- Current price depending on the API
- Total value of the wishlist

### Help / lexicon (`/help`)

MTG term lexicon for when a player is stuck. Linked in the avatar dropdown menu, visible for guests as well as signed-in users.

- **Categories:** Basics, Card types & keywords, Formats & rules, Typical situations
- **Presentation:** search + category filter chips, terms as cards with cross-references ("See also") to related terms
- **Dummy mode ("Trottel-Modus"):** global segmented toggle (Normal / Dummy mode) above all entries. Every term has two explanations: `definitionNormal` (correct, short) and `definitionTrottel` (maximally simplified, humorous, with comparisons — e.g. "Trample = your monster is so fat that the rest tramples over the blockers"). The state is remembered in `localStorage`, activating shows a toast quip.
- **Data (MTG):** `src/app/features/help/help-terms.ts` combines four category files under `src/app/features/help/data/` (`basics.ts`, `keywords.ts`, `formats.ts`, `situations.ts` — the latter with the original type definitions in `types.ts`). Each entry is a `HelpTerm` (`id`, `game`, `category`, `term`, `definitionNormal`, `definitionTrottel`, optional `relatedTerms[]`, optional `steps[]`, optional `exampleCards[]`) — data files themselves declare `HelpTermInput` (= `HelpTerm` without `game`), the field is added once in `help-terms.ts` via `withGame()`. Every text field is a `LocalizedText` (`{ de, en }`) instead of going through ngx-translate — terms need cross-references by ID, which does not fit well into the flat translation namespace. The component picks the language via `translate.currentLang()`. 235 MTG entries in total (16 basics, 195 keywords, 11 formats, 13 situations): `keywords.ts` covers practically every keyword ever printed (evergreen, recurring/"deciduous", ability words without their own rules text, expert/historical mechanics, discontinued mechanics) — a few newer/rare entries carry a `// NOTE` comment where the exact current wording should be checked against Scryfall/the Comprehensive Rules before publication. German parenthetical additions to terms are informal paraphrases for understanding, not verified official Wizards localizations. `basics.ts` additionally covers all card types, mana basics and zones; `formats.ts` a format overview (Standard/Modern/Legacy/Vintage/Pioneer/Pauper/Draft/Sealed), deliberately phrased around the stable concept instead of a concrete (quickly outdated) rotation/restricted date.
- **Data (Yu-Gi-Oh!):** same pattern under `src/app/features/help/data-ygo/`, IDs with a `ygo-` prefix (so they stay guaranteed unique against the MTG IDs in the combined `HELP_TERMS` list). 143 entries (29 basics, 62 keywords, 11 formats, 12 situations) — full coverage like for MTG, but measured against YGO's actual "keyword" scope: every monster card type by Extra Deck membership, every summon type (Normal to Link), monster/spell/trap subtypes incl. discontinued ones (Gemini, Spirit, Union, Dual, Trap Monster), chain/effect vocabulary, Extra Deck material mechanics, banlist/format overview. Several situations entries are deliberately set up as a deepening of a keyword short entry (e.g. `ygo-chain` → `ygo-chain-resolution-order`), as is already usual in the MTG lexicon.
- **Data (Pokémon):** same pattern under `src/app/features/help/data-pokemon/`, IDs with a `pokemon-` prefix. 113 entries (38 basics, 21 keywords, 8 formats, 12 situations) — full coverage of all "special rule" Pokémon categories ever named across all eras (ex/EX, GX, Tag Team GX, V, VMAX, VSTAR, Prime, LEGEND, BREAK, Radiant, Restored, Shining/Crystal, LV.X), all 5 special conditions, the Poké-Power/Poké-Body → Ability naming history, as well as Mega Evolution and Prism Star as discontinued mechanics. The keyword list is deliberately shorter than for MTG/YGO — Pokémon's ruleset knows neither stack/priority nor a chain system and accordingly has fewer named mechanics; that is full coverage of what the game actually names, not a shortened selection. **No `exampleCards`** on Pokémon entries: unlike `MtgApiService`/`YugiohApiService`, `PokemonApiService.getCardsByNames()` has no DB mirror and fires one live request per name against TCGdex — exactly the rate-limit class of bug that was already found and fixed for Scryfall (see the example cards paragraph below). Can be retrofitted once that is checked or secured by a mirror.
- **Flow diagrams:** "Typical situations" (currently 13 entries) additionally have a `steps[]` array that appears below the definition as a small timeline (numbered pill markers connected by a thin line) — independent of dummy mode, since the flow itself does not simplify, only the explanation about it. A step can optionally carry `branches?: LocalizedText[]` (only used for a real decision fork, e.g. "may" vs. mandatory triggers) — rendered as a small two-box flowchart (`.step-flowchart`/`.step-flowchart-box` in help.scss): a trunk line from the step text down to a fork bar that splits into one short drop per box. Deliberately without arrowheads, in the same restrained line style as the `.step-diagram` connector (DESIGN.md "Frame Adorns, Content Doesn't").
- **Example cards:** `exampleCards?: string[]` (exact card names, matched against `Card.oracleName`) are resolved in the `Help` constructor via `effect()` that reacts to `GameService.currentSlug()` and calls `GameService.cardApi().getCardsByNames()` (name → `imageUrl`) — so for MTG still against the own `scryfall_cards` mirror table instead of live against Scryfall's `cards/named` endpoint, since a page view with so many example card thumbnails otherwise reliably triggers Scryfall's rate limit (already after ~37 almost simultaneous requests 429, with a 15+ second cooldown instead of the assumed fractions of a second), which makes individual images fail to load permanently. For Yu-Gi-Oh! the same method runs against `YugiohApiService` (own DB query with a live API fallback). The mirror query avoids the MTG rate-limit problem completely, so it does not need retry logic either.
- **Multi-game support:** `HelpTerm` carries a `game` field (`GameSlug`), filled via the `withGame()` helper in `help-terms.ts` instead of on every single entry. The help component filters search/categories/example cards by `GameService.currentSlug()`. All three games are covered: MTG under `data/` (235 entries), Yu-Gi-Oh! under `data-ygo/` (143, `ygo-` prefix), Pokémon under `data-pokemon/` (113, `pokemon-` prefix) — the latter works in the lexicon independent of the fact that the Pokémon card search itself is still "prepared" according to the table above.

## API reference

### Scryfall (MTG)

- Search: GET /cards/search?q=!"Name"&unique=prints
- Autocomplete: GET /cards/autocomplete?q=
- Fields: colors, type_line, mana_cost, cmc, rarity, prices.eur, image_uris.normal

### YGOPRODeck (Yu-Gi-Oh)

- Exact search: GET /api/v7/cardinfo.php?name=Dark+Magician
- Fuzzy search: GET /api/v7/cardinfo.php?fname=Dark+Mag
- All cards: GET /api/v7/cardinfo.php?misc=yes
- Fields: type, attribute, level, atk, def, card_images, card_prices, banlist_info

### EDHREC (MTG community decks)

- Average deck: GET https://json.edhrec.com/pages/commanders/[slug].json
- Slug format: lowercase, special characters removed, spaces → hyphens
- npm: edhrec-recs

### YGOPRODeck deck browser (Yu-Gi-Oh community decks)

- List: GET https://ygoprodeck.com/api/decks/getDecks.php?_sft_category=[category]&sort=[sort]&limit=[N]&offset=[M]
- Categories (exactly as in the `filter-format` select on ygoprodeck.com/deck-search/, values checked live via curl against `getDecks.php` one by one for non-empty results): `Tournament Meta Decks`, `Tournament Meta Decks OCG`, `Tournament Meta Decks Worlds`, `Tournament Meta Decks (Genesys)`, `meta decks`, `non-meta decks`, `theorycrafting decks`, `master duel decks`, `genesys decks`, `speed duel decks`, `goat format decks`, `edison format decks`, `domain format decks`, `trinity format decks`, `worlds format decks`, `world championship decks`, `anime decks`, `fun/casual decks`. Deliberately not included: `Tournament Meta Decks (Genesys OCG)` (0 decks live), `Tournament Meta Decks OCG (Asian-English)`/`(China)`, `common charity decks`.
- Fields per deck: `deck_name`, `format`, `deck_views`, `deck_price`, `pretty_url`, `tournamentName`/`tournamentPlacement`, `main_deck`/`extra_deck`/`side_deck` (each a **JSON string** with one card ID per physical copy, duplicates repeated - condensed server-side in the edge function into `{cardId, quantity}[]`)
- No CORS header → edge function proxy needed (`ygoprodeck-decks-proxy`), but no special user agent/grant needed (unlike Moxfield) - a normal server fetch without a browser fingerprint returns 200, confirmed live (2026-10-28)

## Card types per game

### MTG

- Categorization by colors: W, U, B, R, G
- Relevant fields: type_line, mana_cost, cmc, rarity
- Foil as its own variant

### Yu-Gi-Oh

- Categorization by attribute: FIRE, WATER, EARTH, WIND, LIGHT, DARK
- Card types: Monster, Spell, Trap
- Combat values: ATK / DEF
- No foil
- Banlist status: Forbidden / Limited / Semi-Limited

## Conventions

- Prefer signals over RxJS
- Do NOT store card data in Supabase — only card_id + game_id,
  fetch the rest on demand from the respective API
- Always fetch prices fresh from the API (never cached)
- Always filter queries by game_id
