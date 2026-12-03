import { File } from "expo-file-system";
import { uploadSocialMedia, type SocialMediaUpload } from "./api";

export function uploadCapture(uri: string, boundaries: number[]): Promise<SocialMediaUpload> {
  const form = new FormData();
  form.append("rowBoundaries", JSON.stringify(boundaries));
  form.append("file", new File(uri));
  return uploadSocialMedia(form);
}
