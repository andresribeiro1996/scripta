import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { toSlides } from "./slides.js";

async function banded(width: number, height: number, bands: Array<[number, number, number, number]>) {
  const raw = Buffer.alloc(width * height * 3, 255);
  for (const [from, to, r, g] of bands) {
    for (let y = from; y < to; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 3;
        raw[i] = r;
        raw[i + 1] = g;
        raw[i + 2] = 0;
      }
    }
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
}

async function pixel(jpeg: Buffer, x: number, y: number) {
  const { data } = await sharp(jpeg).extract({ left: x, top: y, width: 1, height: 1 }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return [data[0] ?? -1, data[1] ?? -1, data[2] ?? -1];
}

function near(actual: number[], expected: number[]) {
  actual.forEach((v, i) => assert.ok(Math.abs(v - (expected[i] ?? 0)) < 12, `${actual} vs ${expected}`));
}

test("an image already within 4:5 becomes one 1080x1350 slide", async () => {
  const png = await sharp({ create: { width: 1080, height: 1000, channels: 3, background: { r: 200, g: 0, b: 0 } } }).png().toBuffer();
  const slides = await toSlides(png, []);
  assert.equal(slides.length, 1);
  const meta = await sharp(slides[0]!).metadata();
  assert.equal(meta.width, 1080);
  assert.equal(meta.height, 1350);
  near(await pixel(slides[0]!, 540, 675), [200, 0, 0]);
});

test("a 1200x4000 image with boundaries at 1300 and 2700 cuts at those rows", async () => {
  const png = await banded(1200, 4000, [
    [0, 1300, 200, 0],
    [1300, 2700, 0, 200],
    [2700, 4000, 200, 200],
  ]);
  const slides = await toSlides(png, [1300, 2700]);
  assert.equal(slides.length, 3);
  near(await pixel(slides[0]!, 540, 10), [200, 0, 0]);
  near(await pixel(slides[0]!, 540, 1170 - 10), [200, 0, 0]);
  near(await pixel(slides[1]!, 540, 10), [0, 200, 0]);
  near(await pixel(slides[2]!, 540, 10), [200, 200, 0]);
});

test("a row taller than a slide is cut at slide height", async () => {
  const png = await banded(1080, 3000, [[0, 3000, 200, 0]]);
  const slides = await toSlides(png, [3000, 5000]);
  assert.equal(slides.length, 3);
  for (const slide of slides.slice(0, 2)) near(await pixel(slide, 540, 1340), [200, 0, 0]);
  const lastHeight = 3000 - 2 * 1350;
  near(await pixel(slides[2]!, 540, lastHeight - 5), [200, 0, 0]);
});

test("an image needing more than 10 slides is scaled down to exactly 10", async () => {
  const png = await banded(800, 20000, [
    [0, 100, 0, 200],
    [100, 20000, 200, 0],
  ]);
  const slides = await toSlides(png, []);
  assert.equal(slides.length, 10);
  for (const slide of slides) {
    const meta = await sharp(slide).metadata();
    assert.equal(meta.width, 800);
    assert.equal(meta.height, 1000);
  }
  near(await pixel(slides[9]!, 400, 990), [200, 0, 0]);
  near(await pixel(slides[9]!, 400, 10), [200, 0, 0]);
  near(await pixel(slides[9]!, 5, 500), [0, 200, 0]);
});

test("many short boundaries within ten slide heights are cut evenly at the canvas width", async () => {
  const png = await banded(1080, 12000, [
    [0, 11000, 0, 200],
    [11000, 12000, 200, 0],
  ]);
  const boundaries = Array.from({ length: 11 }, (_, i) => (i + 1) * 1000);
  const slides = await toSlides(png, boundaries);
  assert.ok(slides.length <= 10);
  assert.equal(slides.length, 9);
  for (const slide of slides) {
    const meta = await sharp(slide).metadata();
    assert.equal(meta.width, 1080);
    assert.equal(meta.height, 1350);
  }
  near(await pixel(slides[8]!, 540, 1000 * 0 + 5), [0, 200, 0]);
  near(await pixel(slides[8]!, 540, 12000 - 8 * 1350 - 10), [200, 0, 0]);
});

test("every slide is JPEG 4:5 and at most 1080 wide", async () => {
  const png = await banded(600, 2400, [[0, 2400, 0, 200]]);
  const slides = await toSlides(png, [900]);
  for (const slide of slides) {
    const meta = await sharp(slide).metadata();
    assert.equal(meta.format, "jpeg");
    assert.equal(meta.width, 600);
    assert.equal(meta.height, 750);
  }
});
