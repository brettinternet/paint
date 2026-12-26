// Native OS emoji helpers (SPEC "Whiteboard extras"): layout keeps the 12×12 world-pixel cell so
// wrapping, carets, and bounds stay identical across peers while rendering uses crisp native glyphs.
import { GLYPH_HEIGHT } from "./glyphs";

/** Side of an emoji cell in world pixels: one text line. */
export const EMOJI_SIZE = GLYPH_HEIGHT;

/** System color emoji font stack used on the canvas and in the stamp picker. */
export const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

/** Matches text an emoji keyboard produces: emoji-presentation characters, VS16, and keycaps. */
const EMOJI = /\p{Emoji_Presentation}|\uFE0F|\u20E3/u;

/** Whether `text` holds an emoji; for one grapheme cluster, whether it draws as an emoji cell. */
export const hasEmoji = (text: string) => EMOJI.test(text);

/**
 * Draws one native emoji grapheme cluster centered inside canvas-pixel box (x, y, width, height).
 */
export function drawNativeEmoji(
  ctx: CanvasRenderingContext2D,
  cluster: string,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const size = Math.min(width, height);
  if (size <= 0) return;
  const fontPx = Math.max(1, size * 0.86);
  ctx.save();
  ctx.font = `${fontPx}px ${EMOJI_FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  const m = ctx.measureText(cluster);
  const ascent = m.actualBoundingBoxAscent;
  const descent = m.actualBoundingBoxDescent;
  const cx = x + width / 2;
  if (Number.isFinite(ascent) && Number.isFinite(descent) && ascent + descent > 0) {
    ctx.fillText(cluster, cx, y + height / 2 + (ascent - descent) / 2);
  } else {
    ctx.textBaseline = "middle";
    ctx.fillText(cluster, cx, y + height / 2);
  }
  ctx.restore();
}
