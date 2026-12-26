// The text tool's editor: a real <textarea> over the canvas, so IME, paste, selection, and phone
// keyboards work. Its glyphs are transparent and laid out on the bitmap font's cell grid; the
// rasterizer draws the visible text as a draft, so committing it changes no pixel. Browsers hide
// transparent emoji too, so the draft draws ours; the field's own emoji advance is close to, not
// exactly, our two cells, so a caret after an emoji can sit a few pixels off.

import { GLYPH_HEIGHT, GLYPH_WIDTH } from "../raster/glyphs";
import { lineColumns, MAX_TEXT, textLines } from "../raster/text";
import type { Renderer } from "../render/renderer";
import type { TextEdit } from "../tools/text";

/** iOS zooms the page into a focused field whose text is smaller than this, in CSS px. */
const MIN_FIELD_FONT = 16;
/** CSS px kept between the caret and the edge of what is visible. */
const CARET_MARGIN = 8;

type Session = { input(text: string): void; commit(): void; cancel(): void };

export function createTextEditor(
  canvas: HTMLCanvasElement,
  renderer: Renderer,
  session: Session,
): { show(edit: Readonly<TextEdit> | undefined): void } {
  const area = document.createElement("textarea");
  area.className = "text-editor";
  area.ariaLabel = "Text";
  area.spellcheck = false;
  area.autocapitalize = "off";
  area.autocomplete = "off";
  area.wrap = "off";
  area.maxLength = MAX_TEXT;
  area.hidden = true;
  canvas.after(area);

  let edit: Readonly<TextEdit> | undefined;

  /** One glyph cell in CSS px at the current zoom. */
  const cell = (e: Readonly<TextEdit>) => {
    const { zoom } = renderer.getCamera();
    return { w: GLYPH_WIDTH * e.scale * zoom, h: GLYPH_HEIGHT * e.scale * zoom };
  };

  /** Puts the field over the text's glyph cells, one spare column for the caret. */
  const place = () => {
    const e = edit;
    if (!e) return;
    const cam = renderer.getCamera();
    const dpr = renderer.getDpr();
    // Rounded to device pixels exactly as the renderer places world pixels.
    const k = cam.zoom * dpr;
    const left = canvas.offsetLeft + Math.round((e.x - cam.x) * k) / dpr;
    const top = canvas.offsetTop + Math.round((e.y - cam.y) * k) / dpr;
    const lines = textLines(e.text);
    const columns = Math.max(...lines.map(lineColumns)) + 1;
    const { w, h } = cell(e);
    // Laid out at least MIN_FIELD_FONT and scaled down to size.
    const font = h * 0.75;
    const up = Math.max(1, MIN_FIELD_FONT / font);
    const s = area.style;
    s.left = `${left}px`;
    s.top = `${top}px`;
    s.width = `${columns * w * up}px`;
    s.height = `${lines.length * h * up}px`;
    s.fontSize = `${font * up}px`;
    s.lineHeight = `${h * up}px`;
    // A monospace advance is 1ch; spacing makes it exactly one glyph cell.
    s.letterSpacing = `calc(${w * up}px - 1ch)`;
    s.transform = up > 1 ? `scale(${1 / up})` : "";
    s.setProperty("--px", `${up}px`);
    area.scrollLeft = 0;
    area.scrollTop = 0;
  };

  /** Pans the camera so the caret is inside the canvas and the visual viewport (phone keyboards). */
  const keepCaretVisible = () => {
    const e = edit;
    if (!e) return;
    const view = canvas.getBoundingClientRect();
    let top = view.top;
    let bottom = view.bottom;
    let left = view.left;
    let right = view.right;
    const vv = window.visualViewport;
    if (vv) {
      top = Math.max(top, vv.offsetTop);
      bottom = Math.min(bottom, vv.offsetTop + vv.height);
      left = Math.max(left, vv.offsetLeft);
      right = Math.min(right, vv.offsetLeft + vv.width);
    }
    const before = area.value.slice(0, area.selectionEnd);
    const line = before.split("\n").length - 1;
    const column = lineColumns(textLines(before.slice(before.lastIndexOf("\n") + 1))[0] ?? []);
    const { w, h } = cell(e);
    const box = area.getBoundingClientRect();
    const x0 = box.left + column * w;
    const y0 = box.top + line * h;
    const shift = (a0: number, a1: number, min: number, max: number) =>
      a1 > max - CARET_MARGIN
        ? a1 - (max - CARET_MARGIN)
        : a0 < min + CARET_MARGIN
          ? a0 - (min + CARET_MARGIN)
          : 0;
    const dx = shift(x0, x0 + w, left, right);
    const dy = shift(y0, y0 + h, top, bottom);
    if (!dx && !dy) return;
    const cam = renderer.getCamera();
    renderer.setCamera({ ...cam, x: cam.x + dx / cam.zoom, y: cam.y + dy / cam.zoom });
  };

  area.addEventListener("input", () => {
    session.input(area.value);
    keepCaretVisible();
  });
  area.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      session.cancel();
    } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      session.commit();
    }
  });
  area.addEventListener("keyup", keepCaretVisible);
  area.addEventListener("pointerup", keepCaretVisible);
  // Focus moving elsewhere in the page commits; the window losing focus does not. Size and color
  // apply to the text being edited, so pressing them keeps the focus here.
  area.addEventListener("blur", () => {
    if (edit && document.hasFocus()) session.commit();
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (edit && event.target instanceof Element && event.target.closest(".options, .palette")) {
        event.preventDefault();
      }
    },
    true,
  );
  window.visualViewport?.addEventListener("resize", keepCaretVisible);
  window.visualViewport?.addEventListener("scroll", keepCaretVisible);
  renderer.onCamera(place);

  return {
    show(next) {
      const opening = !edit && next;
      edit = next;
      if (!next) {
        area.hidden = true;
        area.value = "";
        if (document.activeElement === area) area.blur();
        // Undo any scroll the browser made to reveal the field above a keyboard.
        if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
        return;
      }
      if (opening) {
        area.value = next.text;
        area.hidden = false;
      }
      place();
      if (opening) {
        area.focus({ preventScroll: true });
        area.setSelectionRange(area.value.length, area.value.length);
        keepCaretVisible();
      }
    },
  };
}
