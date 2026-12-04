# Design handoff

How Archilog looks and moves, where every value lives, and how to change it. For designers picking up the visual work and engineers changing screens.

## 1. Direction

- **Visual language:** Orderful (getdesign.md). A vivid red accent (`#e42b0c`) on white, a geometric display face for headings, a neutral grotesque for everything else, rounded corners scaled to the element (D-051), very few shadows.
- **Navigation:** a Divisare-style typographic index. The INDEX menu is a rail of facets on the left and uppercase values in flowing columns on the right, with counts in muted ink. There are no icons in the menu.
- **Themes:** light is the default and dark is the alternate. The viewer, present mode, and compare are always black, because photographs read best on black.
- **Fonts:** Telegraf and Modern Gothic (Orderful's faces) are replaced by the open-license Outfit (display) and Inter (text), bundled with the app. Nothing is loaded from the network.
- **Open item:** the full Orderful DESIGN.md could not be read, because the getdesign MCP needs a sign-in. The tokens use Orderful's public values plus derived steps. To align exactly, sign in to getdesign in a new session, read the file, and change only `src/styles/tokens.css`.

## 2. Where values live

`src/styles/tokens.css` is the only place a raw value may appear. ESLint blocks hex literals in components.

| Group | Tokens | Notes |
| --- | --- | --- |
| Surfaces | `--al-canvas`, `--al-surface`, `--al-surface-2`, `--al-raised`, `--al-hover`, `--al-press`, `--al-scrim` | Light and dark sets under `[data-theme]` |
| Ink | `--al-ink` … `--al-ink-4`, `--al-ink-inverse` | `ink-3` is the lightest text that passes AA on white (4.7:1) |
| Lines | `--al-line`, `--al-line-strong` | Alpha borders |
| Accent | `--al-accent` (+ hover, press, tint), `--al-on-accent`, `--al-focus`, `--al-selection` | Orderful red. Focus rings use the accent |
| Status | `--al-success`, `--al-warning`, `--al-danger` | |
| Viewer | `--al-viewer-*`, `--al-on-image*` | Theme-independent |
| Box groups | `--al-group-<group>`, `--al-on-group`, `--al-on-group-interior` | Outline colors per element group, and label ink on them |
| Shape | `--al-radius-xs/sm/md/lg/xl/full` | 4 / 6 / 8 / 12 / 16 px and pill, by element size; photographs stay square |
| Overlay insets | `--al-inset-list`, `--al-inset-panel` | 6 px around row lists, 16 px panel padding |
| Charts | `--chart-*` in `app.css` | Bklit variables mapped onto the tokens above; marks use the accent |
| Map | `markerColors()` in `src/components/map/style.ts` | Pins read the accent and canvas tokens when the style is built |
| Space | Tailwind's spacing scale, `--spacing: 4px` | 4 px grid in whole pixels (D-123); it follows neither the rem nor the type scale |
| Type | `--al-font-*`, `--al-text-2xs` … `--al-text-display`, `--al-leading-*`, `--al-tracking-*` | Index values are `text-md` on 26 px rows |
| Layout | `--al-topbar-h`, `--al-titlebar-h`, `--al-caption-btn-w`, `--al-rail-w`, `--al-index-row-h`, `--al-panel-w` | The top bar (56 px) is the title bar; `--al-titlebar-h` is the viewer's caption strip. Pages start on a 24 px gutter (`px-6`), under the wordmark |
| Motion | `--al-ease-*`, `--al-dur-*`, `--al-spring-*` | Read by `src/lib/motion.ts`; `/dev/motion` edits them live |

`src/app.css` maps the tokens into Tailwind v4 theme names (`bg-canvas`, `text-ink-2`, `border-line`, `bg-brand`…).

## 3. Layers

1. **Tokens:** `src/styles/tokens.css`.
2. **Primitives:** `src/components/ui`. Button (primary, secondary, ghost, caps, danger, viewer), Tooltip (with Ctrl-hold hints), Popover, Menu and ContextMenu, Dialog, Segmented, Slider, Switch, Checkbox, Input, Kbd, Skeleton. They are Radix restyled by tokens (D-031).
3. **Screens:** `src/screens` and `src/components/*`. These compose primitives and never introduce new raw values.

All copy lives in `src/strings.ts`. Plurals go through `plural()`.

## 4. Screens and their states

| Screen | Key states |
| --- | --- |
| Welcome | First run; drop folders on the window |
| Library and results (`BrowseScreen`) | Skeleton (after 150 ms), empty with a clear action, query error with the faulty span, snips switch, crop padding, grouping |
| Index menu | Rail and values; A–Z or grouped; general index with letters; combinations; type to filter; hover preview |
| Viewer | Fit and 100%, overlay, annotate mode with its key strip, info panel, prev/next |
| Building, person, tag, place pages | Hero, facts line, filters by element and media |
| Inbox and triage | Counts; one image at a time |
| Collections | Covers grid; manual (grid or arrange) and smart; present mode; export |
| Duplicates | Exact and similar; strictness |
| Tags and facets, Folder rules | Manager tables, rule preview |
| Missing | Relink by file, folder, or prefix |
| Settings | Section index on the left; folders, appearance, browsing, keyboard, keywords, storage, data, about |
| Compare | 2 to 4 panes, linked zoom |

`/dev/ui` shows every primitive in every state, and `/dev/motion` lets you tune the motion tokens live. Both are available in browser mode (`pnpm dev`).

## 5. Motion

The rules come from `.claude/skills/apple-design` and were checked by `review-animations` after each UI phase.

- **Direct manipulation** (pan, zoom, drag a box, drag a card) follows the pointer 1:1 with no easing. On release, a pan projects its momentum and settles with a spring. It bounces only after a flick faster than 300 px/s.
- **Springs:** no bounce by default (`--al-spring-*-bounce: 0`). Momentum uses 0.2.
- **Durations:** press 100 ms, fast 140 ms, base 200 ms, slow 320 ms. Exits are faster than entrances (120 ms) and use an ease-out curve.
- **Things opened many times a day get no movement.** The command palette and shortcut sheet open instantly. The index menu, quick look, and the box tag popover fade in 100 ms or less.
- **Reduced motion:** movement becomes a fade or nothing. The Settings motion switch can force reduced motion or full motion either way.
- **Skeletons** pulse with a CSS opacity keyframe and stay still with reduced motion.

## 6. Accessibility

- Every interactive element is reachable by keyboard, and focus rings use `--al-focus`.
- Present mode, compare, and dialogs are modal: they trap focus and give it back when they close. The viewer takes focus when it opens, keeps the grid's keys from reaching the grid, and gives focus back when it closes (it does not trap Tab).
- The grid is a `role="grid"` with selection state. The index uses menus. Suggestions use combobox and listbox roles.
- Announcements go through `aria-live`: result counts, the selected box ("Window, box 3 of 12"), and the slide number.
- Contrast: body text is `ink` and `ink-2`. `ink-3` passes AA. `ink-4` is only for placeholders and disabled text.
- Text on box group colors uses `--al-on-group` and stays readable in both themes.

## 7. Changing the look

- **Colors, type, spacing, motion:** edit `tokens.css`. Light and dark are separate blocks.
- **A new component state:** add it to the primitive, then show it on `/dev/ui`.
- **Copy:** edit `strings.ts`.
- **Check the result:** run `pnpm dev` and look at `/dev/ui`, then `pnpm check`.
