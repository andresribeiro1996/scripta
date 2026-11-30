import { LocalizedError } from "../../../i18n/index.js";

export class ScreenshotError extends LocalizedError {}

export class InvalidScreenshotError extends ScreenshotError {
  constructor() {
    super("reports.invalidScreenshot");
  }
}

export class ScreenshotDimensionsTooLargeError extends ScreenshotError {
  constructor(maxDimension: number) {
    super("reports.screenshotTooLarge", { px: maxDimension });
  }
}
