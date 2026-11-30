import sharp from "sharp";

const ACCEPTED_UPLOAD_FORMATS = new Set(["jpeg", "png", "webp", "gif", "heif"]);

export function isAcceptedUploadFormat(format: string | undefined): boolean {
  return format !== undefined && ACCEPTED_UPLOAD_FORMATS.has(format);
}

export function blockUnsafeImageLoaders(): void {
  sharp.block({ operation: ["VipsForeignLoadSvg", "VipsForeignLoadPdf"] });
}
