import sharp from "sharp";

const MAX_WIDTH = 1080;
const MAX_SLIDES = 10;
const MAX_PIXELS = 16_777_216;
const MAX_ASPECT = 50;
const SCALE_STEP = 0.95;

export class ImageTooTallError extends Error {
  constructor() {
    super("Image is too tall to slice");
    this.name = "ImageTooTallError";
  }
}

function cutAtBoundaries(rowBoundaries: number[], scale: number, imageHeight: number, canvasHeight: number): number[] | null {
  const boundaries = rowBoundaries
    .map((row) => Math.round(row * scale))
    .filter((row) => row > 0 && row < imageHeight)
    .sort((a, b) => a - b);
  const cuts = [0];
  let y = 0;
  while (imageHeight - y > canvasHeight) {
    let next = y + canvasHeight;
    for (const row of boundaries) if (row > y && row <= y + canvasHeight) next = row;
    y = next;
    cuts.push(y);
    if (cuts.length > MAX_SLIDES) return null;
  }
  return cuts;
}

export async function toSlides(png: Buffer, rowBoundaries: number[]): Promise<Buffer[]> {
  const source = sharp(png, { limitInputPixels: MAX_PIXELS });
  const { width, height } = await source.metadata();
  if (!width || !height) throw new Error("Image has no dimensions");
  if (height > MAX_ASPECT * width) throw new ImageTooTallError();

  const pad = await sharp(png, { limitInputPixels: MAX_PIXELS })
    .extract({ left: 0, top: 0, width: 1, height: 1 })
    .removeAlpha()
    .raw()
    .toBuffer();
  const background = { r: pad[0] ?? 0, g: pad[1] ?? 0, b: pad[2] ?? 0 };

  const canvasWidth = Math.min(MAX_WIDTH, width);
  const canvasHeight = Math.round((canvasWidth * 5) / 4);
  const fitScale = (MAX_SLIDES * canvasHeight) / height;

  const widthScale = canvasWidth / width;
  const mustShrinkToFit = widthScale > fitScale;
  let scale = widthScale;
  let cuts: number[] | null;
  let imageWidth: number;
  let imageHeight: number;
  for (;;) {
    imageWidth = Math.max(1, Math.round(width * scale));
    imageHeight = Math.max(1, Math.round(height * scale));
    cuts = cutAtBoundaries(rowBoundaries, scale, imageHeight, canvasHeight);
    if (cuts) break;
    if (mustShrinkToFit && scale <= fitScale) {
      imageHeight = Math.min(imageHeight, MAX_SLIDES * canvasHeight);
      cuts = [];
      for (let y = 0; y < imageHeight; y += canvasHeight) cuts.push(y);
      break;
    }
    scale = mustShrinkToFit ? Math.max(fitScale, scale * SCALE_STEP) : scale * SCALE_STEP;
  }

  const resized = await sharp(png, { limitInputPixels: MAX_PIXELS })
    .removeAlpha()
    .resize(imageWidth, imageHeight, { fit: "fill" })
    .raw()
    .toBuffer();

  const left = Math.floor((canvasWidth - imageWidth) / 2);
  const slides: Buffer[] = [];
  for (const [i, top] of cuts.entries()) {
    const sliceHeight = (cuts[i + 1] ?? imageHeight) - top;
    const offset = cuts.length === 1 ? Math.floor((canvasHeight - sliceHeight) / 2) : 0;
    slides.push(
      await sharp(resized, { raw: { width: imageWidth, height: imageHeight, channels: 3 } })
        .extract({ left: 0, top, width: imageWidth, height: sliceHeight })
        .extend({
          top: offset,
          bottom: canvasHeight - sliceHeight - offset,
          left,
          right: canvasWidth - imageWidth - left,
          background,
        })
        .jpeg({ quality: 88 })
        .toBuffer(),
    );
  }
  return slides;
}
