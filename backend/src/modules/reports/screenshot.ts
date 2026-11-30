import sharp from "sharp";
import { isAcceptedUploadFormat } from "../../storage/uploadFormats.js";
import { InvalidScreenshotError, ScreenshotDimensionsTooLargeError } from "./domain/errors.js";

export const MAX_SCREENSHOT_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_SCREENSHOT_INPUT_DIMENSION = 8000;
const MAX_SCREENSHOT_SIDE = 2000;
const SCREENSHOT_QUALITY = 80;

export async function encodeScreenshot(bytes: Buffer): Promise<Buffer> {
  let metadata;
  try {
    metadata = await sharp(bytes).metadata();
  } catch {
    throw new InvalidScreenshotError();
  }
  if (!metadata.width || !metadata.height || !isAcceptedUploadFormat(metadata.format)) throw new InvalidScreenshotError();
  if (metadata.width > MAX_SCREENSHOT_INPUT_DIMENSION || metadata.height > MAX_SCREENSHOT_INPUT_DIMENSION) {
    throw new ScreenshotDimensionsTooLargeError(MAX_SCREENSHOT_INPUT_DIMENSION);
  }
  return sharp(bytes)
    .rotate()
    .resize({ width: MAX_SCREENSHOT_SIDE, height: MAX_SCREENSHOT_SIDE, fit: "inside", withoutEnlargement: true })
    .webp({ quality: SCREENSHOT_QUALITY })
    .toBuffer();
}
