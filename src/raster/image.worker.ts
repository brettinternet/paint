// Compresses an inserted picture off the main thread so large photos never stall drawing.
import {
  detectImageMime,
  fitDimensions,
  imageBitmapSize,
  imageWorldSize,
  MAX_IMAGE_BYTES,
} from "./image";

export type ImageEncodeRequest = { id: number; blob: Blob };
export type ImageEncodeResponse =
  | { id: number; ok: true; w: number; h: number; bytes: Uint8Array }
  | { id: number; ok: false; error: string };

const QUALITIES = [0.82, 0.68, 0.52] as const;
const MIN_SIDE = 32;

const scope = globalThis as unknown as {
  onmessage: (event: MessageEvent<ImageEncodeRequest>) => void;
  postMessage(message: ImageEncodeResponse, transfer?: Transferable[]): void;
};

async function encodeCandidate(
  canvas: OffscreenCanvas,
  preferred: "image/webp" | "image/jpeg",
  quality: number,
): Promise<{ bytes: Uint8Array; mime: "image/webp" | "image/jpeg" } | undefined> {
  const out = await canvas.convertToBlob({ type: preferred, quality });
  if (out.type === preferred) {
    const bytes = new Uint8Array(await out.arrayBuffer());
    if (detectImageMime(bytes)) return { bytes, mime: preferred };
  }
  if (preferred === "image/webp") {
    const jpeg = await canvas.convertToBlob({ type: "image/jpeg", quality });
    const bytes = new Uint8Array(await jpeg.arrayBuffer());
    if (detectImageMime(bytes)) return { bytes, mime: "image/jpeg" };
  }
  return undefined;
}

export async function compressImageBitmap(
  bitmap: ImageBitmap,
): Promise<{ w: number; h: number; bytes: Uint8Array }> {
  const [w, h] = imageWorldSize(bitmap.width, bitmap.height);
  let [bw, bh] = imageBitmapSize(bitmap.width, bitmap.height);
  let mime: "image/webp" | "image/jpeg" = "image/webp";

  for (let pass = 0; pass < 8; pass++) {
    const canvas = new OffscreenCanvas(bw, bh);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    // Flatten transparent areas onto white if falling back to opaque JPEG; preserve alpha for WebP.
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    if (mime === "image/jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, bw, bh);
    }
    ctx.drawImage(bitmap, 0, 0, bw, bh);

    for (const quality of QUALITIES) {
      const candidate = await encodeCandidate(canvas, mime, quality);
      if (!candidate) continue;
      if (candidate.mime !== mime) {
        // Browser fell back from WebP to JPEG; re-draw once over white so transparency isn't black.
        mime = candidate.mime;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, bw, bh);
        ctx.drawImage(bitmap, 0, 0, bw, bh);
        const whiteBg = await encodeCandidate(canvas, mime, quality);
        if (whiteBg && whiteBg.bytes.byteLength <= MAX_IMAGE_BYTES) {
          return { w, h, bytes: whiteBg.bytes };
        }
        continue;
      }
      if (candidate.bytes.byteLength <= MAX_IMAGE_BYTES) {
        return { w, h, bytes: candidate.bytes };
      }
    }

    const nextLong = Math.max(MIN_SIDE, Math.floor(Math.max(bw, bh) * 0.75));
    const [nw, nh] = fitDimensions(bw, bh, nextLong);
    if (nw === bw && nh === bh) break;
    bw = nw;
    bh = nh;
  }

  throw new Error("Picture could not be compressed within the size limit");
}

scope.onmessage = async ({ data: { id, blob } }) => {
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(blob);
    const { w, h, bytes } = await compressImageBitmap(bitmap);
    const buffer = bytes.buffer as ArrayBuffer;
    scope.postMessage({ id, ok: true, w, h, bytes }, [buffer]);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read picture";
    scope.postMessage({ id, ok: false, error: message });
  } finally {
    bitmap?.close();
  }
};
