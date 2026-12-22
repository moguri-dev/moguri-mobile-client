/**
 * Moguri keeps every picture as a PNG of at most 8 MiB. A phone camera's JPEG is far larger than that once it is a PNG, so a photo above
 * this many pixels is made smaller on the phone before it is sent. A PNG is sent as it is: screenshots are small and their text must stay sharp.
 */
export const PHOTO_PIXELS = 2_000_000;
/** Above this the phone does not try to decode the picture; the gateway's own limit then refuses it. */
const DECODE_BYTES = 48 * 1024 * 1024;
const PHOTO = /\.(jpe?g|webp)$/i;

/** The size that keeps the shape within `maxPixels`, or null when the picture already fits. */
export function fitted(width: number, height: number, maxPixels: number = PHOTO_PIXELS): { width: number; height: number } | null {
  if (!(width > 0 && height > 0) || width * height <= maxPixels) return null;
  const scale = Math.sqrt(maxPixels / (width * height));
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

export interface PreparedFile { file: File; /** What was done to the file, for the screen. Null when it is sent as picked. */ note: string | null }

/**
 * A photo that is too large for Moguri as a smaller JPEG, and any other file as it is. Decoding and encoding happen off the main
 * thread. A picture the phone cannot decode is sent as picked, so the computer is the one that refuses it.
 */
export async function preparePicture(file: File): Promise<PreparedFile> {
  const untouched = { file, note: null };
  if (!PHOTO.test(file.name) || file.size > DECODE_BYTES || typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") return untouched;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const size = fitted(bitmap.width, bitmap.height);
    if (!size) return untouched;
    const canvas = new OffscreenCanvas(size.width, size.height), context = canvas.getContext("2d");
    if (!context) throw new Error("The phone gave no 2D canvas.");
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    const name = file.name.replace(/\.[^.]+$/, ".jpg");
    return { file: new File([blob], name, { type: "image/jpeg" }), note: `${file.name} was made smaller before sending (${bitmap.width} × ${bitmap.height} to ${size.width} × ${size.height} pixels), because Moguri keeps pictures up to 8 MiB.` };
  } catch (failure) {
    // The name stays out of the log: file names are the user's content.
    console.error("A picture could not be made smaller on the phone; it is sent as picked.", failure instanceof Error ? failure.name : typeof failure);
    return untouched;
  } finally {
    bitmap?.close();
  }
}
