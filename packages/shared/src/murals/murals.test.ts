import assert from "node:assert/strict";
import { test } from "node:test";
import { compactMuralBlocks, createDuplicateCandidate, dropRetiredBlocks, duplicateBlock, ensureBookBlockHeights, fitHeroProfileBlocks, layoutsOverlap, moveMuralBlock, muralDragScrollSpeed, muralThemeId, toggleMuralBlockExpansion, withMuralBlockLayout, withoutEmptyBlocks, withoutUnfilledImages, type MuralBlock } from "./murals.js";

const reading = (y: number, h: number): MuralBlock => ({ id: "r", type: "currentlyReading", layout: { x: 0, y, w: 12, h } });
const text = (id: string, y: number, h: number): MuralBlock => ({ id, type: "text", heading: id, layout: { x: 0, y, w: 12, h } });

test("a currentlyReading block shorter than 6 rows grows to 6 and pushes the blocks below it down", () => {
  const blocks = [text("above", 0, 3), reading(3, 4), text("below", 7, 3)];
  const [above, grown, below] = ensureBookBlockHeights(blocks);
  assert.deepEqual(above.layout, { x: 0, y: 0, w: 12, h: 3 });
  assert.deepEqual(grown.layout, { x: 0, y: 3, w: 12, h: 6 });
  assert.deepEqual(below.layout, { x: 0, y: 9, w: 12, h: 3 });
});

test("a shelf keeps its 4 row minimum and a tierlist its 8", () => {
  const shelf: MuralBlock = { id: "s", type: "shelf", title: "S", bookKeys: [], layout: { x: 0, y: 0, w: 12, h: 3 } };
  const tierlist: MuralBlock = { id: "t", type: "tierlist", tierlistId: "tl", layout: { x: 0, y: 3, w: 12, h: 5 } };
  const [grownShelf, grownTierlist] = ensureBookBlockHeights([shelf, tierlist]);
  assert.equal(grownShelf.layout.h, 4);
  assert.deepEqual(grownTierlist.layout, { x: 0, y: 4, w: 12, h: 8 });
});

test("a stats block shorter than 6 rows and a profile shorter than 6 grow and push the blocks below them down", () => {
  const stats: MuralBlock = { id: "st", type: "stats", metrics: ["totalBooks", "booksFinished", "booksInProgress"], layout: { x: 0, y: 3, w: 12, h: 4 } };
  const profile: MuralBlock = { id: "pr", type: "profile", bio: "", favoriteGenres: [], layout: { x: 0, y: 0, w: 12, h: 3 } };
  const below = text("below", 7, 3);
  const [grownProfile, grownStats, shifted] = ensureBookBlockHeights([profile, stats, below]);
  assert.equal(grownProfile.layout.h, 6);
  assert.deepEqual(grownStats.layout, { x: 0, y: 6, w: 12, h: 6 });
  assert.deepEqual(shifted.layout, { x: 0, y: 12, w: 12, h: 3 });
});

test("growing a block leaves no gap in the column beside it", () => {
  const stats: MuralBlock = { id: "st", type: "stats", metrics: ["totalBooks", "booksFinished", "booksInProgress"], layout: { x: 0, y: 0, w: 6, h: 2 } };
  const side: MuralBlock = { ...text("side", 0, 2), layout: { x: 6, y: 0, w: 6, h: 2 } };
  const sideBelow: MuralBlock = { ...text("sideBelow", 2, 3), layout: { x: 6, y: 2, w: 6, h: 3 } };
  const [grown, first, second] = ensureBookBlockHeights([stats, side, sideBelow]);
  assert.deepEqual(grown.layout, { x: 0, y: 0, w: 6, h: 6 });
  assert.deepEqual(first.layout, { x: 6, y: 0, w: 6, h: 2 });
  assert.deepEqual(second.layout, { x: 6, y: 2, w: 6, h: 3 });
});

test("a stats strip stacks one metric per line below full width and two per line at full width", () => {
  const strip: MuralBlock = { id: "st", type: "stats", metrics: ["totalBooks", "booksFinished", "totalHighlights"], layout: { x: 0, y: 0, w: 6, h: 2 } };
  assert.equal(ensureBookBlockHeights([strip])[0].layout.h, 6);
  const wide = { ...strip, layout: { ...strip.layout, w: 12 } };
  assert.equal(ensureBookBlockHeights([wide])[0].layout.h, 4);
  const one = { ...strip, metrics: ["totalBooks"] as never, layout: { ...strip.layout, h: 1 } };
  assert.equal(ensureBookBlockHeights([one])[0].layout.h, 3);
});

test("a stats breakdown with extra metrics grows a row for each ~39pt of extra content", () => {
  const base = ["totalBooks", "booksFinished", "booksInProgress"];
  const heights = [[], ["totalHighlights"], ["totalHighlights", "booksFinishedThisYear"]].map((extra, index) => {
    const block: MuralBlock = { id: `st${index}`, type: "stats", metrics: [...base, ...extra] as never, layout: { x: 0, y: 0, w: 6, h: 3 } };
    return ensureBookBlockHeights([block])[0].layout.h;
  });
  assert.deepEqual(heights, [6, 7, 8]);
});

test("blocks already tall enough come back untouched", () => {
  const blocks = [text("above", 0, 3), reading(3, 6)];
  assert.equal(ensureBookBlockHeights(blocks), blocks);
});

test("muralThemeId passes a valid theme through and falls back to light otherwise", () => {
  assert.equal(muralThemeId("dark"), "dark");
  for (const bad of [undefined, null, "", "system", "nope"]) assert.equal(muralThemeId(bad), "light");
});

test("dropping above a block pushes every collision in the chain and compacts empty rows", () => {
  const blocks = [text("first", 0, 2), text("second", 2, 3), text("gap", 12, 2), text("moving", 16, 2)];
  blocks.push({ ...text("side", 2, 3), layout: { x: 8, y: 2, w: 4, h: 3 } });
  blocks[0].layout.w = 6;
  blocks[1].layout.w = 6;
  const before = structuredClone(blocks);
  const moved = moveMuralBlock(blocks, "moving", { x: 0, y: 0, w: 6, h: 4 });
  assert.deepEqual(moved.map((block) => block.layout.y), [4, 6, 9, 0, 0]);
  for (let i = 0; i < moved.length; i++) {
    for (let j = i + 1; j < moved.length; j++) assert.equal(layoutsOverlap(moved[i].layout, moved[j].layout), false);
  }
  assert.deepEqual(blocks, before);
  assert.deepEqual(moved.map((block) => block.id), blocks.map((block) => block.id));
});

test("a move crossing columns cascades through wide blocks without changing content, size or array order", () => {
  const blocks = [text("moving", 0, 2), text("wide", 5, 3), { ...text("side", 8, 2), layout: { x: 8, y: 8, w: 4, h: 2 } }];
  const moved = moveMuralBlock(blocks, "moving", { x: 0, y: 5, w: 4, h: 2 });
  assert.deepEqual(moved.map((block) => block.layout.y), [0, 2, 5]);
  assert.deepEqual(moved.map((block) => block.id), blocks.map((block) => block.id));
  assert.equal(moved[1].layout.w, 12);
  assert.equal(moved[1].layout.h, 3);
  assert.deepEqual(moveMuralBlock(blocks, "moving", { x: 8, y: 20, w: 4, h: 2 })[1].layout, { ...blocks[1].layout, y: 0 });
});

test("invalid and unchanged mural drops are no-ops", () => {
  const blocks = [text("moving", 0, 2)];
  for (const patch of [{ x: -1 }, { x: 1 }, { y: -1 }, { y: NaN }, { y: Infinity }, { y: 0.5 }, { h: 0 }]) {
    assert.equal(moveMuralBlock(blocks, "moving", { ...blocks[0].layout, ...patch }), blocks);
  }
  assert.equal(moveMuralBlock(blocks, "missing", blocks[0].layout), blocks);
  assert.equal(moveMuralBlock(blocks, "moving", blocks[0].layout), blocks);
});

test("placing a new block at its draft position also rearranges collisions", () => {
  const blocks = [text("first", 0, 2), text("second", 2, 2), text("new", 0, 3)];
  const placed = moveMuralBlock(blocks, "new", blocks[2].layout);
  assert.deepEqual(placed.map((block) => block.layout.y), [3, 5, 0]);
  assert.deepEqual(blocks.map((block) => block.layout.y), [0, 2, 0]);
});

test("downward dragging reorders on entering the next row, regardless of block height", () => {
  const blocks = [text("moving", 0, 2), text("tall", 2, 8), text("last", 10, 2)];
  const before = structuredClone(blocks);
  assert.equal(moveMuralBlock(blocks, "moving", blocks[0].layout), blocks);
  const moved = moveMuralBlock(blocks, "moving", { x: 0, y: 1, w: 12, h: 2 });
  assert.deepEqual(moved.map((block) => block.layout.y), [8, 0, 10]);
  assert.deepEqual(moved.map((block) => block.layout.h), [2, 8, 2]);
  assert.deepEqual(blocks, before);
  const tallMoving = [text("moving", 0, 8), text("next", 8, 8), text("last", 16, 2)];
  assert.deepEqual(moveMuralBlock(tallMoving, "moving", { x: 0, y: 1, w: 12, h: 8 }).map((block) => block.layout.y), [8, 0, 16]);
  for (let i = 0; i < moved.length; i++) {
    for (let j = i + 1; j < moved.length; j++) assert.equal(layoutsOverlap(moved[i].layout, moved[j].layout), false);
  }
});

test("matching blocks swap left and right at half overlap without moving other rows", () => {
  const blocks = [
    { ...text("left", 0, 4), layout: { x: 0, y: 0, w: 6, h: 4 }, expandedFrom: { w: 2, x: 1 } },
    { ...text("right", 0, 4), layout: { x: 6, y: 0, w: 6, h: 4 } },
    text("below", 4, 2),
  ];
  const before = structuredClone(blocks);
  assert.equal(moveMuralBlock(blocks, "left", { x: 2, y: 0, w: 6, h: 4 }), blocks);
  assert.equal(moveMuralBlock(blocks, "right", { x: 4, y: 0, w: 6, h: 4 }), blocks);
  for (const id of ["left", "right"]) {
    const swapped = moveMuralBlock(blocks, id, { x: 3, y: 0, w: 6, h: 4 });
    assert.deepEqual(swapped.map((block) => block.layout), [{ x: 6, y: 0, w: 6, h: 4 }, { x: 0, y: 0, w: 6, h: 4 }, blocks[2].layout]);
    assert.equal(swapped[2], blocks[2]);
    assert.deepEqual(swapped[0].expandedFrom, { w: 2, x: 7 });
    assert.deepEqual(moveMuralBlock(swapped, id, { x: 3, y: 0, w: 6, h: 4 }), blocks);
  }
  assert.deepEqual(blocks, before);
});

test("horizontal swaps preserve intervening blocks and size changes still rearrange collisions", () => {
  const blocks = [0, 4, 8].map((x, index) => ({ ...text(String(index), 0, 4), layout: { x, y: 0, w: 4, h: 4 } }));
  const swapped = moveMuralBlock(blocks, "0", { x: 8, y: 0, w: 4, h: 4 });
  assert.deepEqual(swapped.map((block) => block.layout.x), [8, 4, 0]);
  assert.equal(swapped[1], blocks[1]);
  const resized = moveMuralBlock(blocks, "0", { x: 1, y: 0, w: 5, h: 4 });
  assert.deepEqual(resized.map((block) => block.layout.y), [0, 4, 0]);
  const different = [{ ...blocks[0], layout: { ...blocks[0].layout, w: 3 } }, blocks[1]];
  assert.deepEqual(moveMuralBlock(different, "0", { x: 3, y: 0, w: 3, h: 4 }).map((block) => block.layout), [{ x: 5, y: 0, w: 3, h: 4 }, { x: 0, y: 0, w: 4, h: 4 }]);
});

test("unequal blocks swap in either direction with slight vertical drift and preserve their sizes", () => {
  for (const [w, h] of [[8, 4], [4, 6], [10, 2], [2, 6], [4, 1]]) {
    const blocks = [
      { ...text("left", 0, h), layout: { x: 0, y: 0, w, h } },
      { ...text("right", 0, 4), layout: { x: w, y: 0, w: 12 - w, h: 4 } },
      text("below", Math.max(h, 4), 2),
    ];
    const before = structuredClone(blocks);
    const expected = [{ x: 12 - w, y: 0, w, h }, { x: 0, y: 0, w: 12 - w, h: 4 }, blocks[2].layout];
    for (const id of ["left", "right"]) {
      const block = blocks.find((item) => item.id === id)!;
      const moved = moveMuralBlock(blocks, id, { ...block.layout, x: id === "left" ? 12 - w : 0, y: 1 });
      assert.deepEqual(moved.map((item) => item.layout), expected);
      assert.equal(moved[2], blocks[2]);
    }
    assert.deepEqual(blocks, before);
  }
});

test("unequal swaps keep intervening blocks in the row when the row fits", () => {
  const blocks = [
    { ...text("left", 0, 4), layout: { x: 0, y: 0, w: 2, h: 4 } },
    { ...text("middle", 0, 4), layout: { x: 2, y: 0, w: 4, h: 4 } },
    { ...text("right", 0, 4), layout: { x: 6, y: 0, w: 6, h: 4 } },
  ];
  for (const id of ["left", "right"]) {
    const block = blocks.find((item) => item.id === id)!;
    const moved = moveMuralBlock(blocks, id, { ...block.layout, x: id === "left" ? 10 : 0 });
    assert.deepEqual(moved.map((block) => block.layout.x), [10, 6, 0]);
    assert.deepEqual(moved.map((block) => block.layout.y), [0, 0, 0]);
    assert.deepEqual(moveMuralBlock(moved, id, block.layout), blocks);
  }
});

test("horizontal swaps that cannot fit vertically fall back to collision rearrangement", () => {
  const blocks = [
    { ...text("left", 0, 2), layout: { x: 0, y: 0, w: 6, h: 2 } },
    { ...text("right", 0, 6), layout: { x: 6, y: 0, w: 6, h: 6 } },
    { ...text("below", 2, 4), layout: { x: 0, y: 2, w: 6, h: 4 } },
  ];
  const moved = moveMuralBlock(blocks, "left", { x: 6, y: 0, w: 6, h: 2 });
  assert.deepEqual(moved.map((block) => block.layout.y), [0, 2, 0]);
  for (let i = 0; i < moved.length; i++) {
    for (let j = i + 1; j < moved.length; j++) assert.equal(layoutsOverlap(moved[i].layout, moved[j].layout), false);
  }
});

test("reordering crosses multiple blocks while upward dragging and resizing retain their behavior", () => {
  const blocks = [text("moving", 0, 2), text("first", 2, 2), text("second", 4, 2), text("last", 6, 2)];
  assert.deepEqual(moveMuralBlock(blocks, "moving", { x: 0, y: 1, w: 12, h: 2 }).map((block) => block.layout.y), [2, 0, 4, 6]);
  assert.deepEqual(moveMuralBlock(blocks, "moving", { x: 0, y: 3, w: 12, h: 2 }).map((block) => block.layout.y), [4, 0, 2, 6]);
  assert.deepEqual(moveMuralBlock(blocks, "first", { x: 0, y: 1, w: 12, h: 2 }).map((block) => block.layout.y), [2, 0, 4, 6]);
  assert.deepEqual(moveMuralBlock(blocks, "moving", { x: 0, y: 1, w: 12, h: 3 }).map((block) => block.layout.y), [0, 3, 5, 7]);
});

test("edge scrolling accelerates in both directions and stays still in the center", () => {
  assert.equal(muralDragScrollSpeed(300, 100, 500), 0);
  assert.equal(muralDragScrollSpeed(100, 100, 500), -420);
  assert.equal(muralDragScrollSpeed(500, 100, 500), 420);
  assert.equal(muralDragScrollSpeed(132, 100, 500), -105);
  assert.equal(muralDragScrollSpeed(468, 100, 500), 105);
  assert.equal(muralDragScrollSpeed(700, 100, 500), 420);
  assert.equal(muralDragScrollSpeed(300, 100, 100), 0);
});

test("expansion fills both directions and restores the original position and size after reload", () => {
  const blocks: MuralBlock[] = [
    { ...text("a", 2, 2), layout: { x: 2, y: 2, w: 2, h: 2 } },
    { ...text("right", 3, 2), layout: { x: 8, y: 3, w: 2, h: 2 } },
    { ...text("below", 9, 2), layout: { x: 3, y: 9, w: 2, h: 2 } },
    { ...text("outside", 0, 2), layout: { x: 4, y: 0, w: 2, h: 2 } },
  ];
  const before = structuredClone(blocks);
  const wide = toggleMuralBlockExpansion(blocks, "a", "w", 20);
  assert.deepEqual(wide[0].layout, { x: 0, y: 2, w: 8, h: 2 });
  assert.deepEqual(wide[0].expandedFrom, { w: 2, x: 2 });
  const tall = toggleMuralBlockExpansion(wide, "a", "h", 20);
  assert.equal(tall[0].layout.h, 7);
  assert.deepEqual(tall[0].expandedFrom, { w: 2, x: 2, h: 2, y: 2 });
  const narrow = toggleMuralBlockExpansion(JSON.parse(JSON.stringify(tall)), "a", "w", 20);
  assert.deepEqual(narrow[0].expandedFrom, { h: 2, y: 2 });
  assert.equal(narrow[0].layout.h, 7);
  assert.deepEqual(toggleMuralBlockExpansion(narrow, "a", "h", 20), blocks);
  assert.deepEqual(blocks, before);
  assert.equal(wide[1], blocks[1]);
});

test("expansion respects mural width and both viewport edges without shrinking offscreen blocks", () => {
  const blocks = [{ ...text("a", 3, 2), layout: { x: 4, y: 3, w: 2, h: 2 } }];
  assert.deepEqual(toggleMuralBlockExpansion(blocks, "a", "w", 10)[0].layout, { x: 0, y: 3, w: 12, h: 2 });
  assert.deepEqual(toggleMuralBlockExpansion(blocks, "a", "h", 10.8, 1.2)[0].layout, { x: 4, y: 2, w: 2, h: 8 });
  for (const bottom of [5, 2, NaN, Infinity]) assert.equal(toggleMuralBlockExpansion(blocks, "a", "h", bottom, 3), blocks);
  const blocked = [...blocks, { ...text("b", 3, 2), layout: { x: 6, y: 3, w: 2, h: 2 } }];
  assert.deepEqual(toggleMuralBlockExpansion(blocked, "a", "w", 10)[0].layout, { x: 0, y: 3, w: 6, h: 2 });
  const surrounded = [...blocked, { ...text("left", 3, 2), layout: { x: 0, y: 3, w: 4, h: 2 } }];
  assert.equal(toggleMuralBlockExpansion(surrounded, "a", "w", 10), surrounded);
  const below = [...blocks, { ...text("below", 5, 2), layout: { x: 4, y: 5, w: 2, h: 2 } }];
  assert.deepEqual(toggleMuralBlockExpansion(below, "a", "h", 10)[0].layout, { x: 4, y: 0, w: 2, h: 5 });
  assert.equal(toggleMuralBlockExpansion(blocks, "missing", "w", 10), blocks);
});

test("manual resizing clears only the resized axis toggle while moving keeps both toggles", () => {
  const blocks = [{ ...text("a", 0, 2), layout: { x: 0, y: 0, w: 2, h: 2 } }];
  const expanded = toggleMuralBlockExpansion(toggleMuralBlockExpansion(blocks, "a", "w", 10), "a", "h", 10);
  assert.deepEqual(withMuralBlockLayout(expanded[0], { ...expanded[0].layout, w: 6 }).expandedFrom, { h: 2, y: 0 });
  const moved = moveMuralBlock(expanded, "a", { ...expanded[0].layout, y: 12 });
  assert.deepEqual(moved[0].expandedFrom, { w: 2, x: 0, h: 2, y: 0 });
  assert.equal(toggleMuralBlockExpansion(moved, "a", "h", 10)[0].layout.h, 2);
});

test("moving an expanded block keeps its original inset and older saved toggles still restore", () => {
  const blocks = [{ ...text("a", 3, 2), layout: { x: 4, y: 3, w: 2, h: 2 } }];
  const expanded = toggleMuralBlockExpansion(blocks, "a", "h", 10);
  const moved = moveMuralBlock(expanded, "a", { ...expanded[0].layout, y: 12 });
  assert.deepEqual(toggleMuralBlockExpansion(moved, "a", "h", 20)[0].layout, { x: 4, y: 3, w: 2, h: 2 });
  const duplicate = createDuplicateCandidate(expanded[0], expanded);
  assert.deepEqual(toggleMuralBlockExpansion([duplicate], duplicate.id, "h", 20)[0].layout, { x: 0, y: 3, w: 2, h: 2 });
  const [mural] = duplicateBlock([{ id: "m", name: "M", theme: "light", blocks: expanded, createdAt: "", updatedAt: "", shareToken: null, shareUrl: null, folderId: null }], "m", "a");
  const last = mural.blocks.at(-1)!;
  assert.deepEqual(toggleMuralBlockExpansion(mural.blocks, last.id, "h", 20).at(-1)!.layout, { x: 0, y: 3, w: 2, h: 2 });
  const legacy = [{ ...blocks[0], layout: { ...blocks[0].layout, w: 8 }, expandedFrom: { w: 2 } }];
  assert.deepEqual(toggleMuralBlockExpansion(legacy, "a", "w", 10), blocks);
});


test("compaction packs columns and wide blocks without changing dimensions, content or order", () => {
  const blocks = [text("wide", 12, 2), { ...text("left", 3, 4), layout: { x: 0, y: 3, w: 6, h: 4 } }, { ...text("right", 6, 2), layout: { x: 6, y: 6, w: 6, h: 2 } }, text("last", 20, 3)];
  const before = structuredClone(blocks);
  const packed = compactMuralBlocks(blocks);
  assert.deepEqual(packed.map((block) => block.layout.y), [4, 0, 0, 6]);
  assert.deepEqual(packed.map((block) => ({ ...block, layout: { ...block.layout, y: 0 } })), before.map((block) => ({ ...block, layout: { ...block.layout, y: 0 } })));
  assert.deepEqual(blocks, before);
  assert.equal(compactMuralBlocks(packed), packed);
  assert.deepEqual(compactMuralBlocks(packed.filter((block) => block.id !== "wide")).map((block) => block.layout.y), [0, 0, 4]);
  for (let i = 0; i < packed.length; i++) {
    for (let j = i + 1; j < packed.length; j++) assert.equal(layoutsOverlap(packed[i].layout, packed[j].layout), false);
  }
});

test("compaction preserves expansion insets and rejects invalid geometry", () => {
  const blocks = [{ ...text("expanded", 8, 6), expandedFrom: { h: 2, y: 10 } }];
  const packed = compactMuralBlocks(blocks);
  assert.deepEqual(packed[0].expandedFrom, { h: 2, y: 2 });
  assert.deepEqual(toggleMuralBlockExpansion(packed, "expanded", "h", 20)[0].layout, { x: 0, y: 2, w: 12, h: 2 });
  for (const patch of [{ x: -1 }, { y: NaN }, { w: 13 }, { h: 0 }]) {
    const invalid = [{ ...blocks[0], layout: { ...blocks[0].layout, ...patch } }];
    assert.equal(compactMuralBlocks(invalid), invalid);
  }
});

test("dropRetiredBlocks removes readerCard blocks and leaves the rest untouched", () => {
  const profile: MuralBlock = { id: "p", type: "profile", bio: "", favoriteGenres: [], layout: { x: 0, y: 0, w: 6, h: 4 } };
  const card = { id: "c", type: "readerCard", layout: { x: 0, y: 4, w: 6, h: 6 } } as unknown as MuralBlock;
  const stats: MuralBlock = { id: "s", type: "stats", metrics: ["totalBooks"], layout: { x: 6, y: 4, w: 6, h: 6 } };
  assert.deepEqual(dropRetiredBlocks([profile, card, stats]), [profile, stats]);
});

test("ensureBookBlockHeights drops a stale readerCard block instead of throwing", () => {
  const card = { id: "c", type: "readerCard", layout: { x: 0, y: 3, w: 6, h: 6 } } as unknown as MuralBlock;
  assert.deepEqual(ensureBookBlockHeights([text("above", 0, 3), card]).map((block) => block.id), ["above"]);
});

test("compactMuralBlocks drops a stale readerCard block", () => {
  const card = { id: "c", type: "readerCard", layout: { x: 0, y: 0, w: 6, h: 6 } } as unknown as MuralBlock;
  assert.deepEqual(compactMuralBlocks([card, text("below", 6, 2)]).map((block) => [block.id, block.layout.y]), [["below", 0]]);
});

test("withoutUnfilledImages drops image blocks with no image and closes the gap, keeping any filled one", () => {
  const image = (id: string, y: number, imageId: string): MuralBlock => ({ id, type: "image", imageId, layout: { x: 0, y, w: 12, h: 3 } });
  const shown = withoutUnfilledImages([image("empty", 0, ""), image("filled", 3, "img-1"), text("below", 6, 3)]);
  assert.deepEqual(shown.map((block) => [block.id, block.layout.y]), [["filled", 0], ["below", 3]]);
});

test("fitHeroProfileBlocks shrinks the profile to its hero height and pulls the blocks below up", () => {
  const profile: MuralBlock = { id: "pr", type: "profile", bio: "", favoriteGenres: [], layout: { x: 0, y: 0, w: 12, h: 8 } };
  const stats: MuralBlock = { id: "st", type: "stats", metrics: ["totalBooks"], layout: { x: 0, y: 8, w: 12, h: 4 } };
  const [fitted, movedStats, movedBelow] = fitHeroProfileBlocks([profile, stats, text("below", 12, 3)]);
  assert.deepEqual(fitted.layout, { x: 0, y: 0, w: 12, h: 4 });
  assert.deepEqual(movedStats.layout, { x: 0, y: 4, w: 12, h: 4 });
  assert.deepEqual(movedBelow.layout, { x: 0, y: 8, w: 12, h: 3 });
});

test("fitHeroProfileBlocks returns the same array when no profile changes", () => {
  const blocks = [text("a", 0, 3)];
  assert.equal(fitHeroProfileBlocks(blocks), blocks);
});

test("fitHeroProfileBlocks never grows a profile past the height it already has", () => {
  const profile: MuralBlock = { id: "pr", type: "profile", bio: "Reads late", favoriteGenres: ["Fantasy", "Romance", "Horror", "Classics", "Poetry"], layout: { x: 0, y: 0, w: 12, h: 8 } };
  const blocks = [profile, text("below", 8, 3)];
  assert.equal(fitHeroProfileBlocks(blocks), blocks);
});

test("fitHeroProfileBlocks keeps a block beside a narrow profile in place and closes the gap below", () => {
  const profile: MuralBlock = { id: "pr", type: "profile", bio: "", favoriteGenres: [], layout: { x: 0, y: 0, w: 6, h: 7 } };
  const beside: MuralBlock = { id: "side", type: "text", heading: "side", layout: { x: 6, y: 0, w: 6, h: 7 } };
  const fitted = fitHeroProfileBlocks([profile, beside, text("below", 7, 3)]);
  assert.deepEqual(fitted.map((block) => [block.id, block.layout]), [
    ["pr", { x: 0, y: 0, w: 6, h: 4 }],
    ["side", { x: 6, y: 0, w: 6, h: 7 }],
    ["below", { x: 0, y: 7, w: 12, h: 3 }],
  ]);
});

test("withoutEmptyBlocks drops book and quote blocks that resolve to nothing and closes the gap", () => {
  const shelf: MuralBlock = { id: "shelf", type: "shelf", title: "", bookKeys: [], layout: { x: 0, y: 0, w: 12, h: 3 } } as unknown as MuralBlock;
  const quote: MuralBlock = { id: "quote", type: "quote", bookKey: "", highlightId: "", layout: { x: 0, y: 3, w: 12, h: 3 } } as unknown as MuralBlock;
  const collection: MuralBlock = { id: "collection", type: "quoteCollection", quotes: [], layout: { x: 0, y: 6, w: 12, h: 3 } } as unknown as MuralBlock;
  const shown = withoutEmptyBlocks([shelf, quote, collection, text("below", 9, 3)], []);
  assert.deepEqual(shown.map((block) => [block.id, block.layout.y]), [["below", 0]]);
});

test("withoutEmptyBlocks keeps book and quote blocks that resolve", () => {
  const books = [{ _key: "b1", Title: "Dune", highlights: [{ BookmarkID: "h1", Text: "Fear is the mind-killer." }] }];
  const spotlight = { id: "spotlight", type: "spotlight", bookKey: "b1", layout: { x: 0, y: 0, w: 12, h: 3 } } as unknown as MuralBlock;
  const quote = { id: "quote", type: "quote", bookKey: "b1", highlightId: "h1", layout: { x: 0, y: 3, w: 12, h: 3 } } as unknown as MuralBlock;
  assert.deepEqual(withoutEmptyBlocks([spotlight, quote], books).map((block) => block.id), ["spotlight", "quote"]);
});
