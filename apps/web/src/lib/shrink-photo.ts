import { SITE_PHOTO_LONGEST_SIDE } from "@/lib/site";

/**
 * Makes a photo smaller in the browser before it is sent (P5-Q13): a phone's camera gives 4,000 pixels and more
 * across, which a site log does not need and a weak signal does not carry. The longest side becomes at most
 * 2,000 pixels and the result is a JPEG. A file that is small enough already, or that the browser cannot read as
 * a picture, is given back as it is; the server checks whatever arrives.
 */
export async function shrinkPhoto(file: File): Promise<File> {
  if (typeof createImageBitmap !== "function") return file;
  let picture: ImageBitmap;
  try {
    picture = await createImageBitmap(file);
  } catch {
    return file;
  }
  try {
    const longest = Math.max(picture.width, picture.height);
    if (longest <= SITE_PHOTO_LONGEST_SIDE && file.size <= 1_500_000) return file;
    const scale = Math.min(1, SITE_PHOTO_LONGEST_SIDE / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    const pen = canvas.getContext("2d");
    if (!pen) return file;
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/jpeg", 0.85);
    });
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[A-Za-z0-9]{1,5}$/, "")}.jpg`, { type: "image/jpeg" });
  } finally {
    picture.close();
  }
}
