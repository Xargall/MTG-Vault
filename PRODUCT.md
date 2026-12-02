# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

Angular PWA, installable and offline-capable. Used equally on phone and desktop.

## Users

The operator and a small, personally invited circle (friends, play group). Registration only via invite code, sign-in via Google. Public growth is not planned. A 24-hour guest demo with pre-filled data exists for showing the app off.

The users are collectors and players who want to know and maintain their card holdings across several TCGs.

## Product Purpose

A self-made, ad-free TCG collector with no paywall and no card limit. It keeps the collection current and ties it to deck building. That way you always know what you own, what a deck is still missing and what that costs.

Success means: the collection is current, and anyone who wants to buy cards on the go has the wishlist with current prices at hand immediately.

## Positioning

- **No paywall, no limit:** no subscription features, no ads, no card cap.
- **Several TCGs in one app:** Magic and Yu-Gi-Oh! active, Pokémon prepared, One Piece planned.
- **Deck ↔ collection:** precons (MTGJSON) and community decks (EDHREC) are matched directly against the own collection. Missing cards go onto the wishlist.
- **Own control:** filters, features and data model are self-built and follow the own needs rather than a product roadmap.

## Operating Context

Two equally important situations of use:

- **At home (phone or desktop):** capture new cards and keep the collection current. The camera scanner on the phone works inconsistently, so capturing often goes through search and manual adding. On top of that: building and matching decks and maintaining the wishlist.
- **On the go (phone):** in the shop or at game night, open the wishlist, see what a deck is missing and what it costs, and buy cards.

## Capabilities and Constraints

- Areas: dashboard, collection, decks (currently MTG only), wishlist, scanner, profile, settings, legal notice (Impressum).
- The active game is chosen globally. All data is kept separate per game (game_id).
- Card data, images and prices come on demand from Scryfall or YGOPRODeck. Supabase only holds IDs, quantities, condition and foil. Prices are never cached.
- Scanner: Gemini Vision reads the line with set code and collector number. The Gemini key is stored per user in the settings. The scanner is locked in demo mode.
- Bilingual: German and English (ngx-translate).
- Legal: a German legal notice (§ 5 TMG) must be reachable without login.
- Open: AI deck suggestions are planned in CLAUDE.md via the Anthropic API. Whether and when they come is not decided.

## Brand Commitments

- Name: **TCG Vault** (the repo is historically called MTG-Vault).
- Live at tcg-vault.mathias-mayer.de.

## Evidence on Hand

- Real collection, deck and wishlist data of the users in Supabase.
- Demo seed (`DemoSeedService`) with a pre-filled collection, decks and wishlist for guests.
- No testimonials, user numbers or press quotes. Such claims must not be invented.

## Product Principles

1. **The collection is the truth.** Every view (decks, wishlist, prices) ultimately answers the question: what do I have, and what am I missing?
2. **On the go, seconds count.** Wishlist, prices and missing cards must be reachable on the phone without detours.
3. **Capturing must not depend on the scanner.** Manual search and adding are an equal main path, not a fallback.
4. **Every game by its own rules.** Categories, fields and variants follow the respective TCG (colors vs. attributes, foil only where it exists). Nothing is lumped together.
5. **No artificial limits.** No feature is withheld to push toward an upgrade.
