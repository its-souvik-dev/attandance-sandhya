/** Every photo is made smaller than this on the phone, before it is sent. */
export const MAX_BYTES = 200_000;
export const MAX_SIDE = 640;

const SCALES = [1, 0.85, 0.7];
/** Below 0.5 faces become hard to review, so shrink the picture instead. */
const QUALITIES = [0.8, 0.7, 0.6, 0.5];

export type Encode = (type: string, quality: number, scale: number) => Promise<Blob | null>;

/**
 * Finds the best-looking WebP under the limit. Safari cannot encode WebP and silently returns PNG,
 * so the returned type is checked; those phones send JPEG and the server stores it as WebP.
 */
export async function compress(encode: Encode): Promise<Blob> {
  const probe = await encode("image/webp", QUALITIES[0]!, 1);
  const type = probe?.type === "image/webp" ? "image/webp" : "image/jpeg";
  for (const scale of SCALES) {
    for (const quality of QUALITIES) {
      const reuse = type === "image/webp" && scale === 1 && quality === QUALITIES[0];
      const blob = reuse ? probe : await encode(type, quality, scale);
      if (blob?.type === type && blob.size <= MAX_BYTES) return blob;
    }
  }
  throw new Error("PHOTO_TOO_LARGE");
}

export async function captureFrame(video: HTMLVideoElement): Promise<Blob> {
  const fit = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const source = document.createElement("canvas");
  source.width = Math.round(video.videoWidth * fit);
  source.height = Math.round(video.videoHeight * fit);
  source.getContext("2d")!.drawImage(video, 0, 0, source.width, source.height);

  return compress((type, quality, scale) => {
    let canvas = source;
    if (scale !== 1) {
      canvas = document.createElement("canvas");
      canvas.width = Math.round(source.width * scale);
      canvas.height = Math.round(source.height * scale);
      canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
    }
    return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  });
}
