---
name: Orchestrator
description: Self-hosted automation console. Terminal Cobalt theme, dark by default with a light variant.
colors:
  cobalt: "#1972DB"
  cobalt-soft: "color-mix(in srgb, #1972DB 14%, transparent)"
  cobalt-line: "color-mix(in srgb, #1972DB 32%, transparent)"
  cobalt-glow: "color-mix(in srgb, #1972DB 55%, transparent)"
  cobalt-text-dark: "#5B9DF0"
  cobalt-text-light: "#1667C6"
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

<!-- impeccable:design-map -->
Name: Orchestrator
Colors: primary: cobalt #1972DB; neutral: night-bg #0A0E14; signal: signal-ok oklch(0.72 0.13 155); primary: cobalt-soft color-mix(in srgb, #1972DB 14%, transparent) (+26 more in the sidecar)
Fonts: JetBrains Mono (page-title, stat-value, data, caption); Inter (entity-name, body, control)
Type sizes: page-title 26px, stat-value 26px, entity-name 13px, body 13px, control 12.5px, data 11.5px, caption 10.5px
Spacing: xs 4px, sm 8px, md 12px, lg 16px, xl 24px, page-x 36px
Radius: sm 6px, md 10px, lg 14px, pill 999px
North Star: "Terminal Cobalt"
Rules:
- The One Blue Rule. Cobalt is the only hue that means "act here" or "you are here".
- Cobalt text rule. Text and icons in cobalt use `--accent-text` (#5B9DF0 dark, #1667C6 light), never `--accent`: #1972DB reads at only 3.4–3.9:1 on the dark surfaces. `--accent` stays for fills, borders and focus rings.
- The Color-Is-State Rule. Green, amber, red and slate appear only when they report a state.
- The Defined Token Rule. Use only the tokens defined in `index.css`.
- The Machine-Speaks-Mono Rule. If a value was produced by the system (an id, a sha, a duration, a count, a path, a timestamp), set it in mono.
- The Comment Caption Rule. Section and column captions are lowercase mono preceded by `//`.
- The Float-Only Shadow Rule. Only things that float above the page (popovers, menus, modals) cast a shadow.
- The Glow-Means-Active Rule. The cobalt glow marks the one primary action or the current location.
Elevation:
- Popover: 0 12px 32px -8px rgba(0,0,0,0.45), 0 2px 6px rgba(0,0,0,0.18)
- Theme Shadow: --shadow
- Cobalt Glow: 0 0 0 1px var(--accent-line), 0 4px 14px -4px var(--accent-glow)
- Focus Halo: 0 0 0 3px var(--accent-soft)
Don't:
- Don't introduce a second accent hue, or use green, amber or red as decoration.
- Don't reference a token that is not defined in `index.css` (for example the removed `--bg-1` and `--bg-3`): it renders transparent.
- Don't put drop shadows on cards, rows or panels that sit in the page; shadows are for popovers and modals.
- Don't use more than one glowing primary element per view.
- Don't hard-code hex values in inline styles.
- Don't use uppercase sans captions or large display type; the largest type in the app is 26px mono.
Do:
- Do use `var(--token)` from `index.css` for every color, radius and font.
- Do set ids, shas, durations, counts and paths in `var(--font-mono)`, and names and actions in Inter.
- Do caption sections and columns as lowercase mono with a `//` prefix in `--text-mute`.
- Do report state with the signal tint recipe (10–12% fill, 25–32% border, signal-colored text).
- Do keep controls at 28/32/36px and radii at 6/10/999px.
- Do give every focusable field the cobalt-line border and the 3px `--accent-soft` halo.
- (+1 more)
Components (15): Buttons, Chips and Status, Inputs, Cards and Tables, Navigation, Default Button, Primary Button, Ghost Button, Danger Button, Filter Chips, Status Badges, Search Input, Table Card, Tabs, Tag Page Title
Map: src/index.css
Full: .impeccable/design-full.md (read a section when you need its detail)
