---
name: Orchestrator
description: Self-hosted automation console. Terminal Cobalt theme, dark by default with a light variant.
colors:
  cobalt: "#1972DB"
  cobalt-soft: "color-mix(in srgb, #1972DB 14%, transparent)"
  cobalt-line: "color-mix(in srgb, #1972DB 32%, transparent)"
  cobalt-glow: "color-mix(in srgb, #1972DB 55%, transparent)"
  signal-ok: "oklch(0.72 0.13 155)"
  signal-warn: "oklch(0.78 0.14 75)"
  signal-err: "oklch(0.66 0.18 22)"
  signal-idle: "oklch(0.65 0.04 250)"
  night-bg: "#0A0E14"
  night-bg-2: "#0E141C"
  night-surface: "#10161F"
  night-surface-2: "#141B26"
  night-surface-hi: "#18202C"
  night-border: "rgba(255, 255, 255, 0.07)"
  night-border-strong: "rgba(255, 255, 255, 0.13)"
  night-text: "#E6ECF2"
  night-text-2: "#A6B0BD"
  night-text-3: "#6E7889"
  night-text-mute: "#4A5365"
  paper-bg: "#F7F7F3"
  paper-bg-2: "#FAFAF7"
  paper-surface: "#FFFFFF"
  paper-surface-2: "#FAFAF6"
  paper-surface-hi: "#F1F1EC"
  paper-border: "rgba(14, 17, 22, 0.09)"
  paper-border-strong: "rgba(14, 17, 22, 0.16)"
  paper-text: "#0E1116"
  paper-text-2: "#424A56"
  paper-text-3: "#6A7280"
  paper-text-mute: "#9AA1AB"
typography:
  page-title:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "26px"
    fontWeight: 500
    letterSpacing: "-0.02em"
  stat-value:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "26px"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-0.02em"
  entity-name:
    fontFamily: "Inter, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 600
  body:
    fontFamily: "Inter, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  control:
    fontFamily: "Inter, system-ui, -apple-system, Segoe UI, sans-serif"
    fontSize: "12.5px"
    fontWeight: 500
  data:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "11.5px"
    fontWeight: 400
  caption:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "10.5px"
    fontWeight: 500
    letterSpacing: "0.04em"
rounded:
  sm: "6px"
  md: "10px"
  lg: "14px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  page-x: "36px"
components:
  button:
    backgroundColor: "{colors.night-surface}"
    textColor: "{colors.night-text}"
    typography: "{typography.control}"
    rounded: "{rounded.sm}"
    padding: "0 14px"
    height: "32px"
  button-hover:
    backgroundColor: "{colors.night-surface-hi}"
  button-primary:
    backgroundColor: "{colors.cobalt}"
    textColor: "#FFFFFF"
    typography: "{typography.control}"
    rounded: "{rounded.sm}"
    padding: "0 14px"
    height: "32px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.night-text-2}"
    rounded: "{rounded.sm}"
    height: "32px"
  button-danger:
    backgroundColor: "{colors.night-surface}"
    textColor: "{colors.signal-err}"
    rounded: "{rounded.sm}"
    height: "32px"
  chip:
    backgroundColor: "{colors.night-surface}"
    textColor: "{colors.night-text-2}"
    rounded: "{rounded.pill}"
    padding: "0 12px"
    height: "28px"
  chip-active:
    backgroundColor: "{colors.cobalt-soft}"
    textColor: "{colors.cobalt}"
  search-input:
    backgroundColor: "{colors.night-surface}"
    textColor: "{colors.night-text}"
    typography: "{typography.data}"
    rounded: "{rounded.md}"
    padding: "0 14px 0 38px"
    height: "36px"
  card:
    backgroundColor: "{colors.night-surface}"
    rounded: "{rounded.md}"
  status-ok:
    backgroundColor: "oklch(0.72 0.13 155 / 0.10)"
    textColor: "{colors.signal-ok}"
    rounded: "{rounded.pill}"
    padding: "3px 10px 3px 8px"
  status-running:
    backgroundColor: "oklch(0.78 0.14 75 / 0.12)"
    textColor: "{colors.signal-warn}"
    rounded: "{rounded.pill}"
    padding: "3px 10px 3px 8px"
  status-err:
    backgroundColor: "oklch(0.66 0.18 22 / 0.10)"
    textColor: "{colors.signal-err}"
    rounded: "{rounded.pill}"
    padding: "3px 10px 3px 8px"
  nav-item:
    backgroundColor: "transparent"
    textColor: "{colors.night-text-2}"
    rounded: "8px"
    padding: "0 10px"
    height: "36px"
  nav-item-active:
    backgroundColor: "{colors.cobalt-soft}"
    textColor: "{colors.cobalt}"
  tab:
    backgroundColor: "transparent"
    textColor: "{colors.night-text-3}"
    typography: "{typography.data}"
    padding: "0 16px"
    height: "38px"
  tab-active:
    textColor: "{colors.cobalt}"
---

# Design System: Orchestrator

## Overview

**Creative North Star: "Terminal Cobalt"**

Orchestrator looks like a well-kept developer console. The background is near-black and the surfaces are layered blue-grey. The writing is that of an engineer's code: page titles are styled as tags (`<Executions />`), section captions are `// comments`, and ids, durations and counts are set in JetBrains Mono. One cobalt blue (#1972DB) carries every intent: the primary action, the active place, focus, and anything running under your control. Everything else stays quiet, so that a red failure or a green success stands out on its own.

People use it in two moods: operating (what failed, what is running, which workers are up) and building (editing a flow in the visual editor and running it again). The design serves both through density and calm rather than decoration. Rows are compact, metadata is small mono text, and color means state, never ornament. The light theme ("paper") keeps the same structure on warm off-white surfaces. Dark is the default.

A faint 32px grid sits behind the app shell. It is the one bit of texture, a nod to the canvas the flow editor lives on.

**Key Characteristics:**
- One accent, cobalt, on near-black layered surfaces; color is reserved for state.
- Mono type for anything a machine produced: ids, hashes, durations, counts, captions, tabs.
- Inter for anything a person named or reads: flow names, labels, buttons, body text.
- Depth comes from surface layers and hairline borders. Shadows are for things that float.
- Developer-tool voice: `<Tag />` titles, `// lowercase` captions, `[artifacts] …` log prefixes.

## Colors

One cobalt accent and four state signals sit on a ladder of blue-grey surfaces. Every value is a CSS custom property in `src/index.css`. Theme values change under `[data-theme="dark"]` and `[data-theme="light"]`; the accent and the signals are shared by both themes.

### Primary
- **Cobalt** (#1972DB, `--accent`): primary buttons, active navigation, the active tab underline, focus rings, links, the running tick, and the slash in page titles.
- **Cobalt Soft** (14% cobalt, `--accent-soft`): fills for active chips and nav items, and the 3px focus halo.
- **Cobalt Line** (32% cobalt, `--accent-line`): borders of active or hovered controls and focused inputs.
- **Cobalt Glow** (55% cobalt, `--accent-glow`): the soft glow under the primary button and the active tab or nav marker, and nowhere else.

### Signals
- **Signal Green** (oklch 0.72 0.13 155, `--ok`): success, a healthy worker, a live server pulse, enabled schedules.
- **Signal Amber** (oklch 0.78 0.14 75, `--warn`): running or in progress, checking, and counters that need a look.
- **Signal Red** (oklch 0.66 0.18 22, `--err`): failure, disconnected, destructive actions.
- **Signal Slate** (oklch 0.65 0.04 250, `--idle`): never run, or neutral.

Signal tints follow a fixed recipe: background at 10–12% alpha, border at 25–32% alpha, and the signal itself as the text color (`.tc-status.ok`, `.tc-btn.danger`).

### Neutral (dark "night" / light "paper")
- **Night Background** (#0A0E14 / paper #F7F7F3, `--bg`): the app canvas behind the grid.
- **Shell** (#0E141C / #FAFAF7, `--bg-2`): titlebar, sidebar, and small inset wells such as the kbd hint.
- **Surface** (#10161F / #FFFFFF, `--surface`): cards, tables, inputs, default buttons, popovers.
- **Surface 2** (#141B26 / #FAFAF6, `--surface-2`): table headers, row hover, selects.
- **Surface Hi** (#18202C / #F1F1EC, `--surface-hi`): hover on ghost and icon buttons, and idle pills.
- **Hairline** (7% white / 9% ink, `--border`) and **Hairline Strong** (13% / 16%, `--border-strong`): every divider, and the borders of buttons and popovers.
- **Text ladder**: `--text` (#E6ECF2 / #0E1116) for primary content, `--text-2` (#A6B0BD / #424A56) for secondary and controls, `--text-3` (#6E7889 / #6A7280) for captions and metadata, and `--text-mute` (#4A5365 / #9AA1AB) for punctuation (`//`, `<`, `/>`, separators) and disabled marks.

### Named Rules
**The One Blue Rule.** Cobalt is the only hue that means "act here" or "you are here". Never add a second accent. A new status needs one of the four signals, not a new color.

**The Color-Is-State Rule.** Green, amber, red and slate appear only when they report a state. A decorative use of a signal color is a bug.

**The Defined Token Rule.** Use only the tokens defined in `index.css`. A `var(--x)` with no definition renders transparent without any error. Input, select and chip wells use `--surface-2`, inset bars use `--bg-2`, and progress tracks use `--surface-hi`. `--bg-1` and `--bg-3` were never defined and have been removed; don't bring them back.

## Typography

**Sans Font:** Inter (bundled locally through `@fontsource`, weights 400/500/600/700, falling back to system-ui and Segoe UI). It is a neutral, highly legible workhorse for names, labels and prose.
**Mono Font:** JetBrains Mono (bundled locally, weights 400/500/600, falling back to ui-monospace and Consolas). It is the brand's voice: titles, captions, tabs, data and the logo.

The base size is 13px with a 1.5 line height and antialiased text. The scale is small and dense on purpose; this is an operator's tool, not a reading surface.

### Hierarchy
- **Page Title** (mono 500, 26px, −0.02em): the `<Name />` tag on each page, with brackets in `--text-3` and the slash in cobalt.
- **Stat Value** (mono 500, 26px, line-height 1, −0.02em): KPI numbers, tinted with a signal color when they report a state.
- **Entity Name** (Inter 600, 13–14px): flow and worker names in rows and cards.
- **Body** (Inter 400, 13px / 1.5): descriptions and form text.
- **Control** (Inter 500, 12.5px): button labels and navigation.
- **Data** (mono 400, 11–12px): ids, hashes, durations (with `tabular-nums`), relative times, inputs for paths and search, tabs, chips.
- **Caption** (mono 500, 10.5px, +0.04em, lowercase, prefixed with `//` in `--text-mute`): table headers, stat labels and section captions.

### Named Rules
**The Machine-Speaks-Mono Rule.** If a value was produced by the system (an id, a sha, a duration, a count, a path, a timestamp), set it in mono. If a person named it (a flow, a worker, a button), set it in Inter.

**The Comment Caption Rule.** Section and column captions are lowercase mono preceded by `//`. Never set them in uppercase sans.

## Layout

- **Shell:** a CSS grid with a 44px titlebar across the top, then a 56px icon sidebar that expands to 220px on hover (220ms, cubic-bezier(.2,.8,.2,1)) next to a scrolling main area.
- **Pages:** centered at a max width of 1320px with 28px top, 36px side and 64px bottom padding. The header row is the title on the left and a toolbar on the right, aligned on the baseline with a 24px gap.
- **Rhythm:** 4px based. Gaps are 4, 6, 8, 12, 16, 18 and 24px; stacked blocks are separated by 12–16px; table cells are padded 14px × 16px, and headers 10px × 16px.
- **Density:** controls are 28px (chips, selects), 32px (buttons) or 36px (search, nav items); the icon buttons in table rows are 26px.
- **Breakpoints (home dashboard):** 1100px collapses two columns to one, and 760px reflows KPIs into two columns and hides secondary table columns.
- **Editor surfaces** (flow detail) fill the viewport edge to edge and ignore the page max width.

## Elevation & Depth

The design is flat and tonal. Depth comes from the surface ladder (bg → bg-2 → surface → surface-2 → surface-hi) and from 1px hairline borders, not from shadows. A card is a surface with a hairline and a 10px radius, with no shadow.

### Shadow Vocabulary
- **Popover** (`0 12px 32px -8px rgba(0,0,0,0.45), 0 2px 6px rgba(0,0,0,0.18)`): floating layers only, such as column filter popovers and menus.
- **Theme Shadow** (`--shadow`; dark `0 1px 0 rgba(255,255,255,0.02) inset, 0 8px 24px rgba(0,0,0,0.35)`, light `0 1px 0 rgba(255,255,255,0.6) inset, 0 4px 12px rgba(14,17,22,0.05)`): available for raised panels, used sparingly.
- **Cobalt Glow** (`0 0 0 1px var(--accent-line), 0 4px 14px -4px var(--accent-glow)` on the primary button; `0 0 8px var(--accent-glow)` on active markers): the accent's own light, never a generic drop shadow.
- **Focus Halo** (`0 0 0 3px var(--accent-soft)` with a `--accent-line` border): every focusable input.

### Named Rules
**The Float-Only Shadow Rule.** Only things that float above the page (popovers, menus, modals) cast a shadow. Things that sit in the page use a surface step and a hairline instead.

**The Glow-Means-Active Rule.** The cobalt glow marks the one primary action or the current location. Two glowing things on screen means one of them is wrong.

## Shapes

Edges are gently rounded and consistent: 6px (`--r-sm`) for buttons, selects and inline wells, 8px for nav items and entity icons, 10px (`--r`) for cards, tables, search fields and popovers, and 14px (`--r-lg`) for large panels. Status badges, chips, counters and the scrollbar thumb are full pills (999px). Small tags and kbd hints use 4px. Borders are always 1px hairlines. Indicator dots are 5–7px circles, sometimes with a 3px tinted ring.

## Components

### Buttons
Compact and quiet until they are the main action.
- **Default** (`.tc-btn`): 32px tall, 14px side padding, 8px icon gap, `--surface` fill, `--border-strong` hairline, Inter 500 12.5px. On hover it moves to `--surface-hi` with a cobalt-line border. Transitions take 120ms.
- **Primary** (`.tc-btn.primary`): a cobalt fill with white text and the cobalt glow; on hover, brightness 1.08. At most one per view.
- **Ghost** (`.tc-btn.ghost`): transparent with `--text-2`; on hover it gets a `--surface-hi` fill and `--text`. Used for secondary toolbar actions.
- **Danger** (`.tc-btn.danger`): red text with a 32% red border, and an 8% red fill on hover.
- **Disabled:** 45% opacity and a not-allowed cursor.
- **Icon button** (`.tc-icon-btn`): 28px square (26px in table rows), transparent, `--text-2`, with a `--surface-hi` fill on hover. In a row, actions sit at 45% opacity and become fully opaque when the row is hovered.

### Chips and Status
- **Filter chip** (`.tc-chip`): a 28px pill in mono 11.5px with a `--surface` fill and a hairline border. When active it takes cobalt-soft, cobalt-line and cobalt text. A count can follow in `--text-3`.
- **Status badge** (`.tc-status`): a pill in mono 11px with a 6px dot, following the signal tint recipe. In the running state the dot pulses (1.2s); the pulse is disabled under reduced motion.
- **Trigger tag** (`.tc-trigger`): a 4px-radius tag in mono 10.5px on `--surface-hi`.

### Inputs
- **Search** (`.tc-search input`): 36px tall with a 10px radius, a `--surface` fill and a hairline border, mono 12px, and the icon inset 13px from the left. On focus it takes a cobalt-line border and the 3px focus halo. A kbd hint sits on the right.
- **Select** (`.tc-worker-select`): 28px tall with a 6px radius on `--surface-2`, mono 11.5px and a custom chevron. On hover the border goes strong; on focus it takes the halo.

### Cards and Tables
- **Card** (`.tc-card`): a `--surface` fill, a hairline border, a 10px radius, clipped, with no shadow.
- **Table** (`.tc-table`): 12.5px rows padded 14×16px with hairline separators. Header cells are `// captions` on `--surface-2`. A hovered row moves to `--surface-2` over 100ms.
- **Stats strip** (`.tc-stats`): four equal cells separated by hairlines, each with a `// label` and a 26px mono value.
- **Worker card** (`.tc-worker-card`): a three-column grid with a 44px cobalt-soft icon block, a name in Inter 600 14px and mono metadata in key/value pairs.

### Navigation
- **Sidebar item** (`.tc-nav-item`): 36px tall with an 8px radius and `--text-2`. When active it uses cobalt-soft and cobalt text, plus a 2px cobalt bar with a glow on the outer left edge. Labels fade in when the sidebar expands.
- **Tabs** (`.tc-flow-tab`): 38px, mono 12px, `--text-3`. The active tab is cobalt with a 2px underline that glows.
- **Brand** (`.tc-brand`): `<O⚡rchestrator/>` in mono 12.5px, followed by the version in `--text-mute` and a green heartbeat dot.

### Signature: Tag-Styled Page Title
`<Executions />` in mono 26px: the angle brackets in `--text-3`, the name in `--text` and the slash in cobalt, with a mono 11.5px subtitle whose numbers are set in `--text`. This is the brand's clearest mark inside the app.

## Do's and Don'ts

### Do:
- **Do** use `var(--token)` from `index.css` for every color, radius and font. Both themes switch for free.
- **Do** set ids, shas, durations, counts and paths in `var(--font-mono)`, and names and actions in Inter.
- **Do** caption sections and columns as lowercase mono with a `//` prefix in `--text-mute`.
- **Do** report state with the signal tint recipe (10–12% fill, 25–32% border, signal-colored text).
- **Do** keep controls at 28/32/36px and radii at 6/10/999px.
- **Do** give every focusable field the cobalt-line border and the 3px `--accent-soft` halo.
- **Do** honor `prefers-reduced-motion` for every pulse, slide and popover entrance.

### Don't:
- **Don't** introduce a second accent hue, or use green, amber or red as decoration.
- **Don't** reference a token that is not defined in `index.css` (for example the removed `--bg-1` and `--bg-3`): it renders transparent. Use `--surface-2`, `--bg-2` or `--surface-hi`.
- **Don't** put drop shadows on cards, rows or panels that sit in the page; shadows are for popovers and modals.
- **Don't** use more than one glowing primary element per view.
- **Don't** hard-code hex values in inline styles. The only exceptions are pure white on cobalt and the Windows close-button red (#E81123).
- **Don't** use uppercase sans captions or large display type; the largest type in the app is 26px mono.
