# Card style tabs and block size presets

## Why

Two mobile editing screens feel heavy. The book **Card style** sheet is one long scroll of six bordered sections and a Fine-tune button. The mural block **Size** tab uses two full-width steppers, two full-width Expand buttons and two paragraphs of notes for what is really "how wide, how tall". The user called the first "needs care" and the second "too big and not elegant". The goal is a calmer screen with the same controls. No new style options.

Mockups: design canvas https://claude.ai/artifact/WSVuisDtwXwXvBKNXwGKJR (boards CardStyleB-Look/Text/Frame and BlockSize-B).

## Approaches

- **A · Compact one scroll.** Keep today's order but shrink every control: strips, segmented rows, a small preview. It's the cheapest option, but it is still a long scroll.
- **B · Look / Text / Frame tabs (picked).** Each tab fits about one phone screen, and the exact values fold into each tab.
- Size, **compact steppers.** A small −/+ pill per axis plus a Fill icon. It keeps every column count, but it is still two steppers.
- Size, **width presets (picked).** Width is ¼ · ⅓ · ½ · ⅔ · Full. Height is a −/+ pill plus Fill.

The user picked B tabs and width presets.

## Card style: tabs

`PerCardStyleFields` gets a `Segmented` tab row, Look · Text · Frame, defaulting to Look. The tab is local state and is not saved. The bordered `Section` cards go away, and each tab is a flat list of rows.

- **Look:** a 3×2 grid of the six `FRAME_LOOKS`. Below it:
  - Cover shape, as a segmented control of `cardAspectRatioOptions`
  - Title & author, as a `ToggleRow` switch
  - Text backdrop, as a segmented control of the four overlay presets, shown only when title & author is on
  - Fade, as a segmented control of `FADE_PRESETS`
  - Press feedback, as a switch
- **Text:**
  - Font, as a 3-column grid of tiles showing "Aa" in each font
  - Size S/M/L/XL
  - Bold and Italic, as two toggles in one segmented-style row
  - Colour swatches
  - The hard-to-read warning stays.
- **Frame:**
  - Corners, as an icon segmented control of `CORNER_PRESETS`
  - Border, as None/Thin/Thick
  - When there is a border:
    - Line style
    - Strength
    - Sides, as an icon segmented control of `BORDER_SIDE_PRESETS`
    - Border colour
    - The saved-for-web caption, as today
  - Shadow, as a switch
- **Exact values:** a collapsed row at the bottom of each tab. It opens only that tab's `StepperRow`s:
  - Look: backdrop % and fade %
  - Text: text size
  - Frame: corners, border width, border strength, and the four side chips
- **Header** (`PerCardStyleForm` only): stays the existing single-book preview row (96-wide card, title, author). A narrower card would drop below `CARD_OVERLAY_TEXT_MIN_WIDTH` (88) and stop previewing text styles. The Inherited/Custom segmented control stays above the tabs.

The same `PerCardStyleFields` also renders in the group sheet (`GroupDetail`) and in the library-wide Style screen's Cards tab (`LibraryStyleView`), so those surfaces get the tabs too. Saving behaviour (debounced `onApply`, immediate `onSaveNow`) is unchanged.

## Block size: presets

This is `LayoutTab` inside the existing `BlockSheet`. The sheet, its block preview and its Content/Style/Size tabs are unchanged. The preview already shows the resize live.

- **Width:**
  - Shows the label "Width" and the caption "6 of 12 columns".
  - Below that is a five-option segmented control: ¼ (3 columns), ⅓ (4), ½ (6), ⅔ (8) and Full (12). Each option has a small fill bar above its label.
  - Choosing an option keeps the block's `x` if the new width fits. If it doesn't, the block slides left to `x = 12 − w`.
  - Blocks in the way are pushed down, as the −/+ steppers already do through `changeBlockLayout` → `moveMuralBlock`. So options are never disabled for overlap; they are disabled only while the sheet is busy.
  - A block whose width matches no preset (5, 7, 9, 10 or 11) shows no selected option, and the caption gives its exact count.
- **Height:**
  - Shows the label "Height" and the caption "N rows".
  - It has a "Fill" text button and a −/+ pill.
  - Fill runs today's vertical `toggleMuralBlockExpansion`. Once the block is expanded, the button reads "Restore".
  - The −/+ pill keeps today's `layoutStepBlocked` disabling and reasons.
- **Width expand/restore button:** removed, because Full replaces it. Any `expandedFrom.w` already saved is cleared by `withMuralBlockLayout` on the next width change, as it is today.
- **Notes:** `murals.expansionNote` is dropped. `murals.moveHint` is shortened to one line, in both en and pt-PT.

The "segmented" rows above are built from the existing `SelectRow`, `PresetRow` and `Tile` controls, because the native `Segmented` needs a selected value and takes no icons.

## Calls I made (check these)

1. **Presets only for width.** A mural can no longer be set to 5, 7, 9, 10 or 11 columns from the phone. Existing blocks at those widths keep their width until a preset is chosen.
2. **The tabs apply everywhere** the card fields appear (book, group and library-wide Cards), so the three surfaces don't drift apart.
3. **The Size tab keeps the sheet's height and preview.** The mockup drew a shorter sheet over the mural. The real sheet shares one height across its three tabs and already previews the block, so the shrink comes from the tab content: two rows instead of four big controls and two paragraphs.

## Out of scope

- The web editors.
- New style fields.
- Game cards (the user said they're fine).
- Moving blocks: long-press and drag stays as it is.

## Left to the builder

- Exact spacing within the design tokens.
- Whether the width fill bars are a small `View` or an icon.
- The tests: `layout.test.ts` for preset placement (keep `x`, slide left, a neighbour pushed down). Mobile has no component tests, so the tabs are checked on the device.
- New i18n keys in both locales.
