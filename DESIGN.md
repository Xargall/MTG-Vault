---
name: TCG Vault
description: A gold-embossed spell book for your own card collection – one structure, a garment of its own per game.
colors:
  ink-night: "#17110b"
  leather-surface: "#241a12"
  oxblood-alt: "#3c1712"
  dried-blood-border: "#55231b"
  tooled-bronze-border: "#8a5a3a"
  parchment-text: "#ecdcb8"
  faded-parchment: "#c9b78f"
  gilt-gold: "#c9a24a"
  burnished-gold: "#e8cd7a"
  ember-danger: "#d9704f"
  aged-bronze: "#8a6a2c"
  verdigris-owned: "#2e7d4f"
  chart-steel-blue: "#5b87a3"
  chart-ember-rust: "#b06a35"
  chart-bronze-green: "#5c8a6c"
  chart-aged-gold: "#b8934a"
  chart-weathered-moss: "#7a8f42"
  chart-faded-amethyst: "#8b76ab"
  chart-dried-blood: "#a8524a"
typography:
  display:
    fontFamily: "Cinzel, serif"
    fontSize: "2.75rem"
    fontWeight: 700
    letterSpacing: "1.5px"
  headline:
    fontFamily: "Cinzel, serif"
    fontSize: "1.1rem"
    fontWeight: 700
    letterSpacing: "0.5px"
  title:
    fontFamily: "Cinzel, serif"
    fontSize: "1rem"
    fontWeight: 700
    letterSpacing: "0.5px"
  body:
    fontFamily: "EB Garamond, serif"
    fontSize: "1rem"
    fontWeight: 400
  label:
    fontFamily: "EB Garamond, serif"
    fontSize: "0.85rem"
    fontWeight: 400
  caption:
    fontFamily: "EB Garamond, serif"
    fontSize: "0.75rem"
    fontWeight: 600
  card-name:
    fontFamily: "Cinzel, serif"
    fontSize: "0.85rem"
    fontWeight: 600
rounded:
  xs: "4px"
  base: "6px"
  card: "8px"
  pill: "999px"
spacing:
  sm: "0.5rem"
  md: "1rem"
  lg: "1.5rem"
components:
  button-primary:
    backgroundColor: "{colors.gilt-gold}"
    textColor: "{colors.ink-night}"
    typography: "{typography.body}"
    rounded: "{rounded.base}"
    padding: "0.5rem"
  button-primary-hover:
    backgroundColor: "{colors.burnished-gold}"
    textColor: "{colors.ink-night}"
  button-danger:
    backgroundColor: "transparent"
    textColor: "{colors.ember-danger}"
    typography: "{typography.label}"
    rounded: "{rounded.base}"
    padding: "4px 12px"
  button-danger-hover:
    backgroundColor: "{colors.ember-danger}"
    textColor: "{colors.ink-night}"
  chip-filter:
    backgroundColor: "transparent"
    textColor: "{colors.faded-parchment}"
    rounded: "{rounded.pill}"
    padding: "4px 12px"
  chip-filter-active:
    backgroundColor: "{colors.faded-parchment}"
    textColor: "{colors.ink-night}"
  input:
    backgroundColor: "{colors.ink-night}"
    textColor: "{colors.parchment-text}"
    typography: "{typography.body}"
    rounded: "{rounded.base}"
    padding: "0.5rem"
  panel:
    backgroundColor: "{colors.leather-surface}"
    textColor: "{colors.parchment-text}"
    rounded: "{rounded.base}"
    padding: "1.5rem"
  card-image:
    rounded: "{rounded.card}"
  badge-quantity:
    backgroundColor: "{colors.ink-night}"
    textColor: "{colors.parchment-text}"
    typography: "{typography.caption}"
    rounded: "{rounded.pill}"
    padding: "1px 8px"
---

# Design System: TCG Vault

## Overview

**Creative North Star: "The Gilded Grimoire"**

TCG Vault is a leather-bound, gold-embossed spell book. Each game is a chapter of its own in it: the structure of the book (header plaque, panels, grids, typography) always stays the same. But each game gets its own garment of color, material and texture. Magic is aged leather with gold leaf, Yu-Gi-Oh! the violet, woven robe of a magician with turquoise fittings, Pokémon dark thunderstorm brown with electric yellow.

The atmosphere belongs to the cover, not the pages. Header, wordmark, page background and the frames of the panels may be opulent: embossing, gold foil, seal pattern, a quiet glow. In lists, forms, card grids and numbers legibility takes priority. There the card scan itself is the jewel and the interface steps back. Interactive elements feel embossed and tangible, like metal fittings on leather: palpable edges, visible depth, clear feedback.

The system is dark throughout. There is no light theme. It quotes the mood of the games but never copies their official brand look: no rebuilt card frames, logos or color codes of Wizards, Konami or The Pokémon Company.

**Key Characteristics:**
- Dark throughout, warm-tinted neutrals instead of gray
- Two serifs: Cinzel (chiselled capitals) for headings, EB Garamond for text
- One accent per game (gold, turquoise, yellow), used sparingly on active and interactive states
- Material textures on surfaces (wood grain, weave, lightning) over a fine noise layer
- Ornament concentrates on header, wordmark and background. Content surfaces stay calm.
- Card images are the only full-color surfaces

## Colors

A warm, night-dark palette of ink, leather and parchment with a single metallic accent. The values in the frontmatter are the MTG default theme on `:root`.

### Primary
- **Gilt Gold** (`gilt-gold`): the accent. Active navigation, primary buttons, focus ring, links, underlines. Used rarely so that it looks like gold leaf.
- **Burnished Gold** (`burnished-gold`): hover stage of the accent and color of the headings h1–h3.

### Secondary
- **Aged Bronze** (`aged-bronze`): accent for individual data series (mana curve), scrollbar thumb and lower stop of the gold-foil wordmark.

### Neutral
- **Ink Night** (`ink-night`): page background (under the faint seal pattern). Also the background of input fields and badges and the text color on gold.
- **Leather Surface** (`leather-surface`): base color of all panels, cards and dialogs, always with a material texture (see Elevation & Depth).
- **Oxblood Alt** (`oxblood-alt`): second surface level for hover areas, placeholders and the shimmer while loading.
- **Dried-Blood Border** (`dried-blood-border`): purely decorative frames (panels, dialogs, dividers). Deliberately below 3:1 contrast.
- **Tooled-Bronze Border** (`tooled-bronze-border`): frames of interactive elements (inputs, selects, filter chips). Reaches 3.2:1 and thereby meets WCAG 1.4.11.
- **Parchment Text** (`parchment-text`): body text.
- **Faded Parchment** (`faded-parchment`): secondary text, labels, inactive chips.

### Semantic
- **Ember Danger** (`ember-danger`): error text, destructive actions, "missing" status, surplus filter. Bright enough for AA (4.5:1) on background and alt surface.
- **Verdigris Owned** (`verdigris-owned`, token `--color-success` + `--color-on-success`; text variant `--color-success-text`): "owned", "saved", completed decks, success toast. Overridden per game.
- **Warning** (`--color-warning` + `--color-on-warning`): "partially owned", warning toast, daily limits.
- **On Accent** (`--color-on-accent`): text and icons on accent and danger surfaces.
- **Derived** (declared on `body` so they follow the game): `--glow-accent` / `--glow-accent-strong` (glow from the accent via `color-mix`) and `--scrim` / `--scrim-strong` (darkening for text over card art).

### Chart Palette
Seven desaturated gem and metal tones for categorical data (MTG colors, Yu-Gi-Oh! attributes): Steel-Blue, Ember-Rust, Bronze-Green, Aged-Gold, Weathered-Moss, Faded-Amethyst, Dried-Blood. Their spacing in hue and lightness keeps the categories distinguishable even with color vision deficiency. Pokémon extends the palette by five slots: `--chart-8` to `--chart-12` (Charcoal-Plum, Cool Slate, Dusty Rose, Deep Indigo, Muted Teal).

### Game Themes
Each game overrides the same tokens via `html[data-game='…']` (was `body[data-game='…']` until 2026-11-03 - moved to `<html>` because a custom property resolved outside `body`'s own subtree, such as the scrollbar color of the browser viewport itself, could never see an override on `body` and instead stayed stuck on the `:root` default/MTG gold - reported live). MTG is the `:root` default.

| Token | Yu-Gi-Oh! ("Dark Magician") | Pokémon ("Pikachu") |
|---|---|---|
| `--color-bg` | `#140b1f` | `#170f05` |
| `--color-surface-solid` | `#241640` | `#2a1f0c` |
| `--color-surface-alt` | `#3a1f5c` | `#3d2e10` |
| `--color-border` | `#4a2f70` | `#4a3814` |
| `--color-border-strong` | `#9068c2` | `#b08d2e` |
| `--color-text` | `#ece3f5` | `#f7edc9` |
| `--color-text-muted` | `#c3aee0` | `#d9c78a` |
| `--color-accent` | `#35b8ae` | `#f7d51d` |
| `--color-accent-hover` | `#5fd9cd` | `#ffe873` |
| `--color-danger` | `#e0687a` | `#e0483f` |
| `--color-bronze` | `#b08d3e` | `#a67c27` |
| Texture | crossed diagonal weave | scattered lightning outlines |

In addition, per game: the header gradients (`--header-grad-top/bottom`, `--header-highlight`), the footer gradient, the lightest stop of the wordmark (`--title-grad-start`), the status colors (`--color-success*`, `--color-warning*`, `--color-on-accent`) and the gem in the logo seal (`--color-gem`). The browser `theme-color` follows `--color-bg` of the active game.

**The One Skin Per Chapter Rule.** Each game gets a complete theme of its own via the **same** tokens. No game invents its own token names or hard-coded colors in components. A new game (One Piece) is only done once it has background, surfaces, borders, text, accent, danger, bronze, header gradients, texture and a tinted variant of the seal pattern.

**The Gilt Leaf Rule.** The accent appears only on what is active, interactive or selected, and on headings. It is never used as a fill color for large areas.

**The Borrowed Mood, Not Borrowed Brand Rule.** Themes quote the mood of a game through material and hue. Official frames, logos, symbol fonts and exact brand colors are not rebuilt.

## Typography

**Display Font:** Cinzel (with serif as fallback)
**Body Font:** EB Garamond (with serif as fallback)

**Character:** Cinzel is Roman capital lettering chiselled in stone and carries titles, card names and the wordmark. EB Garamond is a classic book face, calm and very readable, with italics for flavor. Together they make up the title pages and type area of an old book.

### Hierarchy
- **Display** (700, 2.75rem, tracking 1.5px): only the wordmark "TCG Vault" in the header. It is set as gold foil: a metal gradient clipped to the text, plus a dark shadow.
- **Headline** (700, 1.1rem, tracking 0.5px): dialog titles. In Burnished Gold.
- **Title** (700, 1rem): panel headings in the dashboard, centered, with a fixed minimum height (2.5rem) so that switching between DE and EN shifts nothing.
- **Body** (400, 1rem): body text and values in input fields. Input fields stay at 1rem so iOS does not zoom on focus.
- **Label** (400, 0.85rem): form labels, back links, secondary actions. The most frequent size in the app.
- **Caption** (600, 0.75rem): badges, game picker, metadata. **0.75rem is the hard lower limit** for any text in the app — raised after reading feedback (2026-11-03) from badges/chart labels that had been occasionally as small as 0.6–0.7rem. No exception below that anymore.
- **Card Name** (Cinzel 600, 0.85rem, tracking 0.02em): name under every card image, up to two lines (then ellipsis) with an always fixed two-line height so grid rows stay aligned - on one line two thirds of all names were cut off (review 2026-11-13). Was 400/0.8rem without tracking - Cinzel's chiselled, tightly set forms were hard to read at normal weight and this size on the most repeated line of text in the whole app (every card, every grid) (user feedback 2026-11-03). Stays Cinzel (identity), but heavier and with more air.

**The Breathing Line Rule.** `body` carries `line-height: 1.5` app-wide, headings (`h1`–`h3`) `1.25` - both globally in styles.scss, not repeated per component. Until 2026-11-03 it was not set app-wide at all (only 8 components had their own tight line height for individual badges/labels - those remain as a deliberate exception). Everything else fell back to the "normal" metric of the respective font, which for EB Garamond is noticeably tighter than comfortable reading - exactly the thing that pure contrast/font-size checks (including automated ones like axe-core) do not catch but that stood out in reading feedback as "the rest reads tight" (2026-11-03, among others help/glossary).

**The Chiselled Caps Rule.** Cinzel only for names and titles: headings, card names, wordmark. Never for body text, labels or columns of numbers.

**The Stable Line Rule.** Elements whose text changes length between DE and EN (navigation, panel titles, game picker) get minimum widths or heights. A language switch must not shift the layout.

## Layout

A single-column, centered app under a full-width header plaque. The content width depends on the view: dashboard, collection and decks up to 1100px (the same edge so the page heading does not jump when switching tabs), wishlist and help as a narrow reading column up to 720px, form columns up to 520px, dialogs up to 720px and 85dvh tall. Spacing follows a three-step scale of `sm` (0.5rem), `md` (1rem) and `lg` (1.5rem). Small individual spacings (4px, 6px) occur only inside components.

Card grids are `auto-fill` grids with minimum widths around 130px and gap `md`. They therefore wrap without breakpoints of their own. Card images always have the aspect ratio 5:7.

Two breakpoints:
- **≤ 1024px (phone and tablet):** the main navigation sits at the bottom as a book spine (see Components), the language switcher leaves the header (it stays in the settings). When the plaque scrolls out of view, a slim plaque with wordmark, game picker (as a dropdown, not just a display) and the active game slides in at the top. `--tabbar-offset` keeps the page end and toasts clear. Used to be ≤640px (phone only) - tablets get the same thumb-friendly chrome as phones instead of the desktop head navigation, since there too there is usually no mouse involved (feedback, 2026-11-03). The book spine has five compartments, scanning in the middle (with a lock for guests); the collection's scan button is dropped in this range.
- **≤ 640px (phone):** the plaque itself is single-line (~56px: seal, small wordmark, game picker, help, account) and stays pinned at the top - the slide-in slim plaque is no longer needed here.
- **≤ 480px:** dialogs dock as a bottom sheet at the bottom, side-by-side detail layouts (card image + form) stack.

Everything you tap has at least `--tap-min` (44px) hit area on touch devices (`pointer: coarse`). Safe areas (`env(safe-area-inset-*)`) are respected at header, bars, sheets and scanner.

## Elevation & Depth

A hybrid system. Depth arises mainly from **material**: every surface (`--color-surface`) carries a texture from the game theme over a desaturated noise layer. Panels thereby stand out from the background through their feel, not through shadows. Real shadows are rare and have a fixed role.

### Shadow Vocabulary
- **Gilt Glow** (`box-shadow: 0 0 14px var(--glow-accent)`): permanent, quiet glow in the game's accent around premium panels (treasury, dashboard panels, wishlist total).
- **Mounted Plaque** (`inset 0 1px 0 rgba(255,255,255,0.08), 0 3px 0 var(--color-bg), 0 4px 0 var(--color-accent), 0 10px 24px rgba(0,0,0,0.55)`): the header only. A double gilt edge like on a book plus a real drop shadow so the header sits like a mounted plaque above the page.
- **Carved Slot** (`box-shadow: inset 0 1px 3px rgba(0, 0, 0, 0.45)`): recessed controls, for example the game picker, like a slot cut into the leather.
- **Struck Highlight** (`box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.4)`): sheen edge on gold-filled active segments, such as the active language toggle.
- **Lifted Overlay** (`box-shadow: 0 8px 24px rgba(0, 0, 0, 0.3)`): floating menus and popovers.

**The Material Over Shadow Rule.** Surfaces get their depth from texture and border. Drop shadows are reserved for the header and floating layers. Glow stands for preciousness and is not used as a hover trick on arbitrary elements.

**The Frame Adorns, Content Doesn't Rule.** Ornament (embossing, gold foil, corner decorations, seal pattern) belongs in header, wordmark, page background and panel frames. Lists, forms, card grids and numbers stay free of it.

## Shapes

Slightly rounded corners (6px, `--radius`) for almost everything: panels, dialogs, buttons, inputs. Card images are somewhat rounder at 8px and thereby follow the printed cards. Pills (999px) are reserved for filter chips, quantity and language badges. Circles (50%) exist only for status dots and avatars. Borders are 1px thick. A border in two levels (decorative muted vs. interactive strong) carries a large part of the hierarchy.

Recurring shapes are the diamond seal (a diamond with four rays) in the page background and the mirrored corner decorations of the header plaque.

## Components

### Buttons
Metal fittings on leather, as global classes in `src/styles/_buttons.scss`. Components only add layout.
- **`.btn--primary`:** Gilt Gold filled, text in `--color-on-accent`, sheen edge on top and dark lower edge. The one main action of a view or dialog.
- **`.btn--secondary`:** gold outline. Further actions next to a main action, external links (Cardmarket).
- **`.btn--ghost`:** text weight (Cancel, Back, Edit). With `.btn--flush` flush to the content edge, back actions carry a chevron.
- **`.btn--danger`:** ember outline, fills on hover. For destructive confirmations.
- **`.btn--round`:** round coin, icon only (Add, Scan) – needs an `aria-label`.
- **`.btn--sm` / `.btn--block`, `.icon-btn`:** compact (still 44px on touch), full width, square icon button.
- **Press:** every button sinks in when pressed (`translateY(1px) scale(.98)`, 100ms in / 160ms out), the sheen edge becomes an inner shadow. Hover only for `(hover: hover) and (pointer: fine)`.
- **Disabled:** 55 % opacity, cursor `not-allowed`.
- **Segmented Toggle** (language, sorting): segments in a shared strong frame. The active segment is gold filled with a sheen edge.

### Chips (Filter)
- **Style:** pill, transparent, strong border, 0.8rem, muted text.
- **State:** every chip carries its own `--filter-color`. When active, the chip is filled in that color, the text dark and 600 bold. The surplus filter uses danger.
- **Collection:** the color chips sit in a single, sideways swipeable row that runs to the panel edge (a clipped chip shows that there is more). Below it lies the mana curve as a slim collapsible row; the state is remembered.
- **Back to top:** long pages (collection, help) use `<app-back-to-top>`, a round secondary button at the bottom right above the book spine, visible from one and a half screen heights.

### Cards / Containers
- **Corner Style:** 6px
- **Background:** Leather Surface with game texture
- **Shadow Strategy:** Gilt Glow only on premium panels, otherwise none (see Elevation & Depth)
- **Border:** 1px decorative (Dried-Blood). Linked panels switch to gold on hover.
- **Internal Padding:** `md` for category tiles, `lg` for overview panels and dialogs

### Inputs / Fields
Global foundation in `src/styles/_forms.scss`, applies to every `input`, `select` and `textarea`.
- **Style:** recessed slot (Carved Slot): ground in Ink Night, 1px strong border, 6px, at least 44px tall, font inherited at 1rem (below 16px iOS zooms on focus).
- **Select:** own chevron made of two gradients in `--color-text-muted`, follows every theme. `color-scheme: dark` for the native selection lists.
- **Checkbox:** embossed metal plate – empty recessed, checked gold filled with a checkmark and sheen edge. `.checkbox-label` makes the whole row the hit area.
- **Focus:** global focus ring 2px Gilt Gold with 2px offset (`:focus-visible`).
- **Error:** message in Ember Danger, with "Try again" for network errors.

### Dialogs (`<app-dialog>`)
One shared shell for all dialogs: scroll lock, `role="dialog"`/`aria-modal`, Escape and a click on the backdrop close (only the topmost dialog), focus on open, focus trap, focus return, translated close label, sticky header. Rises briefly on open. On the phone it docks as a bottom sheet at the bottom, slides up and can be swiped away downward by the handle. `bare` omits the header, for dialogs with their own hero.

### Toast
A small leather plaque with a status-colored top edge, rises at the bottom (above the book spine). Optionally with an action ("Undo"), the countdown pauses in a background tab, the message is read out via a live region.

### Navigation
- **Desktop (> 1024px):** centered text links in the header plaque, 0.9rem, minimum width 80px. On hover a golden 2px underline (`scaleX`) grows from the center to 60 %. The active route gets the full underline with glow.
- **Phone and tablet (≤ 1024px) – book spine (Signature):** fixed bar at the bottom made of embossed leather with a gilt edge mirrored upward. Four engraved glyphs with label (each at least 56px tall), all with the diamond of the seal. The active tab gets a gold inlay at the top edge.

### Card Tile (Signature)
The card image is the jewel. Image in 5:7 format with 8px corners, below it the name in Cinzel. Badges sit in the corners of the image: quantity top right and language bottom right (both as a dark pill), status top left as a dot (owned, partial, missing). Missing cards are shown grayscale at half opacity, partially owned ones at 80 %. While loading, a placeholder shimmers (skeleton shimmer between surface and surface-alt).

### Header Plaque (Signature)
An embossed leather plaque: light from above, fine diagonal embossing lines, gradient from the game's header tokens, golden corner decorations, gold-foil wordmark and a double gilt edge as the finish. This is the most opulent surface of the app, and it should stay that way.

### Motion
Heavy, deliberate and quiet: things press in, settle and turn over like pages. Nothing springs, nothing pulses as decoration. Tokens: `--ease-out`, `--ease-in-out`, `--ease-sheet`, `--dur-press` (100ms), `--dur-release` (160ms), `--dur-state` (150ms).
- **Focus moment:** the game switch is a "turning the chapter", a view transition with a 320ms cross-fade.
- **Arrival:** `.reveal-grid` lets grids rise once (240ms, 30ms offset, capped from the 6th element). Filtering, searching and loading more never replay it.
- **Layers:** dialogs 220ms, sheets 300ms on the sheet curve, popovers 160ms from their trigger, toast 260ms. Fading out happens immediately.
- **Data:** editing updates silently, without reloading the page. Running searches leave the old hits standing dimmed.
- **Only `transform`/`opacity`** (progress bars and underlines via `scaleX`). Hover only with a mouse.
- **Reduced motion:** no movement in space, but opacity fades, color changes, a pulsing spinner and a breathing skeleton remain. Functional displays (countdown) also remain.

## Do's and Don'ts

### Do:
- **Do** take colors exclusively from the `--color-*` tokens so that every game theme applies automatically.
- **Do** draw interactive frames with `--color-border-strong` and decorative ones with `--color-border`. Do not mix the two levels.
- **Do** set surfaces with `background: var(--color-surface)` so the material texture comes along. Use `--color-surface-solid` only where a plain color is needed (gradient stops).
- **Do** show card images in 5:7 format with 8px corners and bridge loading states with `.skeleton-shimmer`.
- **Do** stabilize texts whose length changes between DE and EN with minimum dimensions.
- **Do** put new animations behind `prefers-reduced-motion: no-preference` and keep them under 300ms. The only exception is the one-time page build-up.

### Don't:
- **Don't** rebuild official brand looks: no card frames, logos, mana or energy symbols in the rights holders' style as decoration and no exact brand colors of Wizards, Konami or The Pokémon Company. Deliberate exception: the card back in the playtest board (`PlaytestCard`) shows the real MTG card-back image (`public/playtest/mtg-card-back.jpg`) instead of a motif of its own - for the feel of play, explicitly decided by the user despite the trademark risk that comes with it (private, non-commercial project).
- **Don't** carry ornament (gold foil, corner decorations, glow) into lists, forms or card grids.
- **Don't** hard-code color values in components. The only exception is the pure black behind the camera image in the scanner.
- **Don't** use emoji or Unicode glyphs as icons, not even in translations. Icons come as a monoline engraving from the sprite in `app.html`.
- **Don't** build your own buttons, fields or dialog shells per component. There are `.btn`, the form foundation and `<app-dialog>`.
- **Don't** put colored side stripes (`border-left` > 1px) on rows or cards. Status carries a seal of shape and color.
- **Don't** introduce a light theme or pure gray/white. Neutrals are always warm-tinted (or in the tone of the respective game).
- **Don't** use Cinzel for body text, labels or numbers.
- **Don't** use the accent as a large fill area. Its rarity is its effect.
