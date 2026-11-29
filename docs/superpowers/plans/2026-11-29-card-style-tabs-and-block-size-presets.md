# Card style tabs and block size presets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the long Card style scroll with Look / Text / Frame tabs, and replace the mural block Size tab's steppers and expand buttons with width presets plus a compact height row.

**Architecture:**
- The placement maths is a pure helper in `mobile/src/features/murals/layout.ts`, with node tests.
- The UI work is two rewrites:
  - `LayoutTab.tsx`
  - `PerCardStyleFields.tsx`, plus one size tweak in `CardStylePreview`
- These reuse the existing `StyleControls` (`Tile`, `Chip`, `SelectRow`, `PresetRow`, `ToggleRow`, `StepperRow`, `ColorSwatchRow`, `Caption`) and `Segmented`.

**Tech Stack:** Expo 58 / React Native, TypeScript, `node --test` via tsx, @scripta/shared.

**Spec:** `docs/superpowers/specs/2026-11-29-card-style-tabs-and-block-size-presets-design.md`

## Global Constraints

- Every new string goes in both `mobile/src/i18n/messages/en/*.ts` and `mobile/src/i18n/messages/pt-PT/*.ts`. Delete the keys that become unused from both.
- No code comments.
- Touch targets are at least `minimumTouchTarget` (44).
- Colours come only from theme tokens (`useTheme().colors`).
- There are no new style fields and no change to saving behaviour. `onApply` is debounced, and `onSaveNow` saves immediately.
- `GRID_COLUMNS` (12) comes from `@scripta/shared`. Never hard-code 12.
- Verify each task with `cd mobile && npm run typecheck && npm test`. Then run `node scripts/gate.mjs` from the worktree root before committing.

## Notes

- Mobile has no `lint` script and no component tests (`npm test` runs `src/**/*.test.ts` only). So Tasks 2 and 3 are checked by typecheck, the i18n test and the device pass.
- The spec's "segmented" rows are built from `SelectRow`/`PresetRow`/`Tile`. `Segmented` needs a non-null value and takes no icons, and a preset row can have no match.

## Review Focus

1. **A block near the right edge** (x 8, w 4) set to ½ slides left to x 6 instead of failing silently. This is pinned in Task 1.
2. **A preset that pushes neighbours.** Choosing Full on a half-width block that has a neighbour on the same rows must push the neighbour below, not drop the change. This is pinned in Task 1.
3. **A block at a non-preset width** (5 columns) highlights no option, and its caption still reads "5 of 12 columns". This is in Task 2's device check.
4. **The tab content at fontScale 1.3 on a 360dp-wide screen.** The five width options and the Look grid must not wrap or clip. This is in the device check for Tasks 2 and 3.
5. **Title & author off.** The Look tab hides Text backdrop, and switching it back on brings it back with the saved value. This is in Task 3's device check.

---

### Task 1: Width preset placement

**Files:**
- Modify: `mobile/src/features/murals/layout.ts`
- Test: `mobile/src/features/murals/layout.test.ts`

**Interfaces:**
- Produces:
  - `export const WIDTH_PRESETS: readonly { key: "quarter" | "third" | "half" | "twoThirds" | "full"; w: number }[]`. The values are quarter 3, third 4, half 6, twoThirds 8 and full `GRID_COLUMNS`.
  - `export function widthPresetPatch(layout: BlockLayout, w: number): Pick<BlockLayout, "x" | "w">`. It returns `{ x: Math.min(layout.x, GRID_COLUMNS - w), w }`.

- [ ] **Step 1: Write the failing tests** in `layout.test.ts`, with their own block fixtures (the file has no shared helper):
  - `test("a width preset keeps x when it fits")`: `widthPresetPatch({ x: 2, y: 0, w: 4, h: 3 }, 6)` deep-equals `{ x: 2, w: 6 }`.
  - `test("a width preset slides left at the edge")`: `widthPresetPatch({ x: 8, y: 0, w: 4, h: 3 }, 6)` deep-equals `{ x: 6, w: 6 }`. `widthPresetPatch({ x: 6, y: 0, w: 6, h: 3 }, GRID_COLUMNS)` deep-equals `{ x: 0, w: GRID_COLUMNS }`.
  - `test("a full-width preset pushes a same-row neighbour below")`: start with block a at `{x:0,y:0,w:6,h:3}` and b at `{x:6,y:0,w:6,h:3}`. Apply `changeBlockLayout(blocks, "a", widthPresetPatch(a.layout, GRID_COLUMNS))`. The result has a at `{x:0,y:0,w:12,h:3}`, and b's `y` is at least 3.
  - `test("width presets are quarter, third, half, two thirds and full")`: `WIDTH_PRESETS.map((p) => p.w)` deep-equals `[3, 4, 6, 8, GRID_COLUMNS]`.
- [ ] **Step 2: Run** `cd mobile && node --import tsx --test src/features/murals/layout.test.ts`. Expected: FAIL, because `widthPresetPatch` is not exported.
- [ ] **Step 3: Implement** `WIDTH_PRESETS` and `widthPresetPatch` in `layout.ts`, with the signatures above.
- [ ] **Step 4: Run** the same command. Expected: PASS. If the neighbour test shows that `moveMuralBlock` does not push b, stop and report. Do not change shared code.
- [ ] **Step 5: Commit** `layout.ts` and `layout.test.ts` with the message "Add width preset placement for mural blocks".

### Task 2: Size tab with width presets

**Files:**
- Modify: `mobile/src/features/murals/LayoutTab.tsx`
- Modify: `mobile/src/i18n/messages/en/murals.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/murals.ts`
- Modify: `mobile/src/ui/icon.tsx`

**Interfaces:**
- Consumes: `WIDTH_PRESETS` and `widthPresetPatch` from Task 1, plus the existing `layoutStepBlocked`.
- Produces: the `LayoutTab` props are unchanged (`block, blocks, disabled, onToggleExpansion, onChange`). `MuralEditorScreen.tsx` needs no edit. `onToggleExpansion` is now called only with `"h"`.

- [ ] **Step 1: Add the i18n keys** to both locales:

| key | en | pt-PT |
|---|---|---|
| `murals.widthQuarter` | `Quarter width` | `Um quarto da largura` |
| `murals.widthThird` | `A third of the width` | `Um terço da largura` |
| `murals.widthHalf` | `Half width` | `Metade da largura` |
| `murals.widthTwoThirds` | `Two thirds of the width` | `Dois terços da largura` |
| `murals.widthFull` | `Full width` | `Largura total` |
| `murals.widthFullShort` | `Full` | `Total` |
| `murals.fill` | `Fill` | `Preencher` |
| `murals.restore` | `Restore` | `Restaurar` |

  Change `murals.moveHint` to:
  - en: `Close this sheet, then long-press the block to move it.`
  - pt-PT: `Feche esta folha e mantenha o bloco premido para o mover.`

  Delete `murals.expansionNote` from both locales. Delete the `expandHorizontal` icon from `mobile/src/ui/icon.tsx`, because `LayoutTab` was its only user; keep `expandVertical`, which `TierBoard` uses.
- [ ] **Step 2: Rewrite `LayoutTab`.** It has two rows separated by a hairline (`colors.border`), then the move hint as one `Caption`.
  - **Width row:**
    - The heading is the `library.width` label on the left. On the right is the caption `` `${w} ${t("murals.ofColumns", { count: GRID_COLUMNS })}` ``.
    - Below it are five equal-flex `Pressable` segments in one bordered row, with `radii.md` and `overflow: "hidden"`. Each segment is at least `minimumTouchTarget` tall.
    - Each segment shows a 32×6 track (`colors.border`) holding an accent fill of `32 * p.w / GRID_COLUMNS` wide. Under the track is the glyph: `¼`, `⅓`, `½`, `⅔`, or `t("murals.widthFullShort")` for full.
    - Props for each segment:
      - `accessibilityRole="button"`
      - `accessibilityLabel` from a typed map `const WIDTH_LABELS: Record<(typeof WIDTH_PRESETS)[number]["key"], MessageKey> = { quarter: "murals.widthQuarter", third: "murals.widthThird", half: "murals.widthHalf", twoThirds: "murals.widthTwoThirds", full: "murals.widthFull" }` in `LayoutTab.tsx`
      - `accessibilityState={{ selected: block.layout.w === p.w, disabled }}`
      - the selected segment's background is `colors.accentFill`
      - `onPress={() => onChange(widthPresetPatch(block.layout, p.w))}`
      - disabled only when `disabled`
  - **Height row:**
    - On the left are the `murals.height` label and the caption `` `${h} ${t("murals.rowUnit", { count: h })}` ``.
    - Next is a text button reading `murals.fill`, or `murals.restore` when `block.expandedFrom?.h` is set. It has an accent underline and a 44 minimum height. Its accessibility label is the existing `murals.expandSize` / `murals.restoreSize` with `{ label: height.toLowerCase() }`. It calls `onToggleExpansion("h")`.
    - Last is a pill stepper: `radii.full`, 44×44 −/+ buttons, the value in the middle. It keeps today's `layoutStepBlocked` disabling, `library.decrease` / `library.increase` labels, and the `REASON_KEYS` caption under the row when `+` is blocked by edge or overlap.
  - Delete `SizeStepper` and the width Expand/Restore button.
- [ ] **Step 3: Run** `cd mobile && npm run typecheck && npm test`. Expected: all pass, including `i18n.test.ts`. Then run `rg -n "murals.expansionNote|expandHorizontal" mobile/src`. Expected: no matches.
- [ ] **Step 4: Device check** (`device-checker`). Open a mural in the editor, select a half-width block, and open the Size tab:
  - Both rows and the hint fit with no scroll in the 640 sheet.
  - Tapping Full widens the block in the sheet preview and on the mural, and pushes a neighbour down.
  - A 5-column block highlights nothing and reads "5 of 12 columns".
  - Fill turns into Restore and back.
  - It works in pt-PT at fontScale 1.3 on a 360dp-wide screen.
- [ ] **Step 5: Commit** with the message "Size tab: width presets and a compact height row".

### Task 3: Card style tabs

**Files:**
- Modify: `mobile/src/features/library/components/PerCardStyleFields.tsx`
- Modify: `mobile/src/features/library/components/LibraryStyleView.tsx`
- Modify: `mobile/src/i18n/messages/en/library.ts`
- Modify: `mobile/src/i18n/messages/pt-PT/library.ts`

**Interfaces:**
- Consumes: the existing `StyleControls` exports and the `blockStyleOptions` presets.
- Produces: the `PerCardStyleFields` props are unchanged (`draft, canvasColor, onApply, onSaveNow`), so `PerCardStyleForm`, `GroupDetail` and `LibraryStyleView` need no prop changes.

- [ ] **Step 1: Update the i18n keys** in both locales:
  - Add:
    - `library.tabLook`: en `Look`, pt-PT `Aspeto`
    - `library.coverShape`: en `Cover shape`, pt-PT `Formato da capa`
  - Reuse `library.sectionText` and `library.sectionFrame` as the other two tab labels, and `library.sectionExactValues` for the collapsed row.
  - Delete from both locales:
    - `library.fineTune`
    - `library.hideFineTuning`
    - `library.sectionFadeFeedback`
    - `library.looksNote`
    - `library.show`
    - `library.hide`
  - Before deleting each key, run `rg -n "<key>" mobile/src` and keep any key still used elsewhere.
- [ ] **Step 2: Rewrite `PerCardStyleFields`:**
  - **Tabs:**
    - The top is `<Segmented>` with `look | text | frame`, `accessibilityLabel={t("library.style")}`, and local state that defaults to `"look"`.
    - A second local state `exact: boolean` resets to `false` when the tab changes.
    - Delete the local bordered `Section`. Rows sit in one `View` with `gap: spacing.md`.
  - **Look tab:**
    - `FRAME_LOOKS` as `Tile`s with `width="31%"`, three per row. Keep today's selection test and `onSaveNow(look.style)`.
    - A `SelectRow` "Cover shape" (`library.coverShape`) over `cardAspectRatioOptions(locale)`.
    - A `ToggleRow` "Title & author" (`library.titleAuthor`) with `hint={t("library.titleAuthorNote")}`, `checked={draft.showTitleAuthor}`, and `onSaveNow({ showTitleAuthor })`.
    - When `draft.showTitleAuthor` is on, the existing Text backdrop `PresetRow`.
    - The Fade `PresetRow`.
    - A `ToggleRow` "Press feedback" (`library.pressFeedback`) bound to `cardHoverEffect`.
  - **Text tab:**
    - The fonts from `cardFontFamilyOptions(locale)` as `Tile`s, three per row (`width="31%"`). Each shows "Aa" in `cardFontFamily(option.value)` at 18, labelled `option.shortLabel`.
    - The Size `PresetRow`.
    - Bold and Italic as two `Chip`s with `grow`, in one row.
    - The text `ColorSwatchRow`.
    - The hard-to-read warning, as today.
  - **Frame tab:**
    - The corner `Tile`s (4) and the side `Tile`s (5), each as one row that never wraps (`flexDirection: "row"`, `justifyContent: "space-between"`). Corners use `width="23%" tileWidth={52} height={40}`. Sides use `width="19%" tileWidth={48} height={40}`. Shrink the inner `styles.corner` to 28×20 and `styles.sides` to 26×18.
    - The custom-corners caption, the border width `PresetRow`, and the border-gated block (style `SelectRow`, saved-for-web caption, strength, sides, border colour) exactly as today.
    - Shadow becomes a `ToggleRow` (`library.shadow`) bound to `cardShadow`.
  - **Exact values:**
    - Each tab ends with a full-width `Pressable` row, at least 44 tall, with a top hairline. It shows `library.sectionExactValues` and a chevron `Icon`, and has `accessibilityState={{ expanded: exact }}`. It toggles `exact`.
    - When `exact` is on, it shows that tab's existing `StepperRow`s:
      - Look: `library.textBackdrop` (overlay) and `library.cardOpacity`
      - Text: `library.textSize`
      - Frame: `library.corners`, `library.borderWidth`, `library.borderStrength`, and the four side `Chip`s
- [ ] **Step 3: Shrink the preview.** In `CardStylePreview`'s single-book branch (`LibraryStyleView.tsx`), change the card wrapper `width: 96` to `width: 64`. Nothing else in that file changes.
- [ ] **Step 4: Run** `cd mobile && npm run typecheck && npm test`. Expected: all pass. Then run `rg -n "library.fineTune|library.hideFineTuning|library.sectionFadeFeedback|library.looksNote|\"library.show\"|\"library.hide\"" mobile/src`. Expected: no matches. `library.sectionLooks` must still be present (it is used by `StyleTab.tsx`).
- [ ] **Step 5: Device check** (`device-checker`). Open a book → ⋯ → Card style → Custom:
  - Each of Look, Text and Frame fits the sheet (0.85 for the book route, 0.8 of the height for the group sheet) with at most a small scroll.
  - A change in any tab updates the preview.
  - Exact values opens only the current tab's steppers and closes on tab change.
  - Turning Title & author off hides Text backdrop.
  - Border None hides the border block.
  - Also open the library Style screen's Cards tab and a group's Card style sheet; both show the tabs.
  - It works in pt-PT at fontScale 1.3 on a 360dp-wide screen.
- [ ] **Step 6: Commit** with the message "Card style: Look, Text and Frame tabs".
