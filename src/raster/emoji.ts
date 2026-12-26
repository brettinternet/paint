// Pixel emoji (SPEC "Whiteboard extras"): 16-color cells from the generated table in noto-emoji/,
// loaded as a lazy chunk the first time an emoji is drawn. Until it arrives, and for sequences it
// lacks, callers draw their own placeholder.
import { GLYPH_HEIGHT } from "./glyphs";
import { blit, EMPTY, type Raster } from "./raster";

/** Side of an emoji cell in pixels: one text line. */
export const EMOJI_SIZE = GLYPH_HEIGHT;

const CELL_BYTES = (EMOJI_SIZE * EMOJI_SIZE) / 2 + (EMOJI_SIZE * EMOJI_SIZE) / 8;

/** Matches text an emoji keyboard produces: emoji-presentation characters, VS16, and keycaps. */
const EMOJI = /\p{Emoji_Presentation}|\uFE0F|\u20E3/u;

/** Whether `text` holds an emoji; for one grapheme cluster, whether it draws as an emoji cell. */
export const hasEmoji = (text: string) => EMOJI.test(text);

type Table = { index: Map<string, number>; cells: Uint8Array };

let table: Table | undefined;
let loading: Promise<void> | undefined;
const listeners = new Set<() => void>();
const pixels = new Map<number, Uint8Array>();

/**
 * Loads the table once and then calls every `onEmojiLoad` listener. Resolves either way: a failed
 * load leaves emoji as placeholders for the session.
 */
export function loadEmoji(): Promise<void> {
  loading ??= import("./noto-emoji/table").then(
    ({ EMOJI_SIZE: size, EMOJI_KEYS, EMOJI_CELLS }) => {
      if (size !== EMOJI_SIZE) throw new Error(`emoji table is ${size} px, text is ${EMOJI_SIZE}`);
      const index = new Map(
        EMOJI_KEYS.split(" ").map((key, i) => {
          const codes = key.split("_").map((hex) => Number.parseInt(hex, 16));
          return [String.fromCodePoint(...codes), i] as const;
        }),
      );
      const cells = Uint8Array.from(atob(EMOJI_CELLS), (c) => c.charCodeAt(0));
      table = { index, cells };
      for (const fn of listeners) fn();
    },
    (error: unknown) => console.warn("emoji table failed to load", error),
  );
  return loading;
}

/** Calls `fn` when the table arrives, so pixels drawn without it can be drawn again. */
export function onEmojiLoad(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Cell `i` as EMOJI_SIZE² palette indices, row by row, EMPTY where transparent. */
function cellPixels(t: Table, i: number): Uint8Array {
  let out = pixels.get(i);
  if (out) return out;
  const n = EMOJI_SIZE * EMOJI_SIZE;
  const base = i * CELL_BYTES;
  out = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    const opaque = (t.cells[base + n / 2 + (p >> 3)] as number) & (0x80 >> (p & 7));
    const byte = t.cells[base + (p >> 1)] as number;
    out[p] = opaque ? (p & 1 ? byte & 0x0f : byte >> 4) : EMPTY;
  }
  pixels.set(i, out);
  return out;
}

/**
 * The pixels of emoji `cluster` (one grapheme cluster) as EMOJI_SIZE² palette indices, EMPTY where
 * transparent. An unknown skin-tone or ZWJ sequence falls back to its base emoji. Undefined when
 * the table lacks the emoji or has not loaded yet, in which case this starts loading it.
 */
export function emojiPixels(cluster: string): Uint8Array | undefined {
  const t = table;
  if (!t) {
    void loadEmoji();
    return undefined;
  }
  const key = cluster.replace(/\uFE0F/g, "");
  const toneless = key.replace(/[\u{1F3FB}-\u{1F3FF}]/gu, "");
  const i =
    t.index.get(key) ?? t.index.get(toneless) ?? t.index.get(toneless.split("\u200D")[0] ?? "");
  return i === undefined ? undefined : cellPixels(t, i);
}

/**
 * Draws emoji `cluster` with its top-left at (x, y), `scale` × `scale` per pixel. Returns false,
 * drawing nothing, when `emojiPixels` has no pixels for it.
 */
export function drawEmoji(
  r: Raster,
  x: number,
  y: number,
  cluster: string,
  scale: number,
): boolean {
  const p = emojiPixels(cluster);
  if (p) blit(r, x, y, p, EMOJI_SIZE, scale);
  return p !== undefined;
}
