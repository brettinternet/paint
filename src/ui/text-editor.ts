// The text tool's editor: a real <textarea> over the canvas, so IME, paste, undo, and phone
// keyboards work. Its glyphs, caret, and selection are transparent; the rasterizer draws the visible
// text as a draft, so committing it changes no pixel. The field never wraps, because each browser
// breaks lines at punctuation by its own rules: the caret, selection, taps, and vertical keys here
// follow the rasterizer's layout instead.

import { GLYPH_HEIGHT, GLYPH_WIDTH } from "../raster/glyphs";
import {
  canvasFontStack,
  caretOf,
  indexAt,
  isSmoothFont,
  layoutLines,
  lineColumns,
  MAX_TEXT,
  noteColumns,
  noteInnerWidth,
  notePadding,
  SMOOTH_FONT_SIZE,
  type SmoothTextLine,
  smoothCaretOf,
  smoothIndexAt,
  smoothLayoutLines,
  type TextLine,
} from "../raster/text";
import type { Renderer } from "../render/renderer";
import type { TextEdit } from "../tools/text";

/** iOS zooms the page into a focused field whose text is smaller than this, in CSS px. */
const MIN_FIELD_FONT = 16;
/** CSS px kept between the caret and the edge of what is visible. */
const CARET_MARGIN = 8;

type Session = { input(text: string): void; commit(): void; cancel(): void };

const words = new Intl.Segmenter(undefined, { granularity: "word" });

export function createTextEditor(
  canvas: HTMLCanvasElement,
  renderer: Renderer,
  session: Session,
): { show(edit: Readonly<TextEdit> | undefined): void } {
  const area = document.createElement("textarea");
  area.id = "paint-text";
  area.name = "text";
  area.className = "text-editor";
  area.ariaLabel = "Text";
  area.spellcheck = false;
  area.autocapitalize = "off";
  area.autocomplete = "off";
  area.wrap = "off";
  area.maxLength = MAX_TEXT;
  area.hidden = true;
  const caret = document.createElement("div");
  caret.className = "text-caret";
  const marks = document.createElement("div");
  marks.className = "text-marks";
  marks.hidden = true;
  canvas.after(area, marks);

  let edit: Readonly<TextEdit> | undefined;
  /** Selection end a pointer drag extends from. */
  let anchor: number | undefined;
  /** Horizontal position (world px) ArrowUp and ArrowDown keep to across short lines. */
  let goal: number | undefined;

  /** Layout and CSS-pixel geometry for the active edit, unified across classic and smooth fonts. */
  const metrics = (e: Readonly<TextEdit>) => {
    const { zoom } = renderer.getCamera();
    const lineH = GLYPH_HEIGHT * e.scale * zoom;
    const isNote = e.fill !== undefined && e.w !== undefined;
    const font = e.font;
    if (isSmoothFont(font)) {
      const wrapW = isNote ? noteInnerWidth(e.w as number, e.scale) : undefined;
      const lines = smoothLayoutLines(area.value, font, e.scale, wrapW);
      const maxLineW = Math.max(0, ...lines.map((l) => l.width));
      const worldW = wrapW ?? Math.max(GLYPH_WIDTH * e.scale, maxLineW + GLYPH_WIDTH * e.scale);
      return {
        zoom,
        lineH,
        lineCount: lines.length,
        isNote,
        smooth: font,
        boxWidth: worldW * zoom,
        caretWidth: Math.max(1, (e.scale * zoom) / 2),
        caretAdvance: GLYPH_WIDTH * e.scale * zoom,
        caret: (index: number) => {
          const at = smoothCaretOf(lines, index, font, e.scale);
          return { line: at.line, x: at.x * zoom };
        },
        lineWidth: (line: number) => (lines[line] as SmoothTextLine).width * zoom,
        indexAt: (line: number, xCss: number) =>
          smoothIndexAt(lines, line, xCss / zoom, font, e.scale),
      };
    }
    const cellW = GLYPH_WIDTH * e.scale * zoom;
    const wrap = isNote ? noteColumns(e.w as number, e.scale) : undefined;
    const lines = layoutLines(area.value, wrap);
    const columns = wrap ?? Math.max(...lines.map((l) => lineColumns(l.clusters))) + 1;
    return {
      zoom,
      lineH,
      lineCount: lines.length,
      isNote,
      smooth: undefined,
      boxWidth: columns * cellW,
      caretWidth: Math.max(1, cellW / GLYPH_WIDTH),
      caretAdvance: cellW,
      caret: (index: number) => {
        const at = caretOf(lines, index);
        return { line: at.line, x: at.column * cellW };
      },
      lineWidth: (line: number) => lineColumns((lines[line] as TextLine).clusters) * cellW,
      indexAt: (line: number, xCss: number) => indexAt(lines, line, xCss / cellW),
    };
  };

  /** The end of the selection that moves, where the caret is drawn, and the end that stays. */
  const ends = () =>
    area.selectionDirection === "backward"
      ? { focus: area.selectionStart, fixed: area.selectionEnd }
      : { focus: area.selectionEnd, fixed: area.selectionStart };

  /** A line-aligned box on `line` from CSS x `x0` to `x1`. */
  const place = (el: HTMLElement, lineH: number, line: number, x0: number, x1: number) => {
    el.style.left = `${x0}px`;
    el.style.top = `${line * lineH}px`;
    el.style.width = `${x1 - x0}px`;
    el.style.height = `${lineH}px`;
    return el;
  };

  /** Draws the caret, or the selection, over the rendered glyph layout. */
  const draw = () => {
    const e = edit;
    marks.hidden = !e || document.activeElement !== area;
    if (!e || marks.hidden) return;
    const m = metrics(e);
    const { selectionStart: start, selectionEnd: end } = area;
    if (start === end) {
      const at = m.caret(start);
      place(caret, m.lineH, at.line, at.x, at.x);
      caret.style.width = `${m.caretWidth}px`;
      marks.replaceChildren(caret);
      for (const animation of caret.getAnimations()) animation.currentTime = 0;
      return;
    }
    const a = m.caret(start);
    const b = m.caret(end);
    const spans: HTMLElement[] = [];
    for (let line = a.line; line <= b.line; line++) {
      const x0 = line === a.line ? a.x : 0;
      const x1 = line === b.line ? b.x : m.lineWidth(line);
      if (x1 <= x0) continue;
      const span = place(document.createElement("div"), m.lineH, line, x0, x1);
      span.className = "text-selection";
      spans.push(span);
    }
    marks.replaceChildren(...spans);
  };

  const select = (fixed: number, focus: number) => {
    area.setSelectionRange(
      Math.min(fixed, focus),
      Math.max(fixed, focus),
      focus < fixed ? "backward" : "forward",
    );
    draw();
  };

  /** The text index nearest a point in the viewport. */
  const indexAtPoint = (e: Readonly<TextEdit>, clientX: number, clientY: number) => {
    const box = area.getBoundingClientRect();
    const m = metrics(e);
    return m.indexAt(Math.floor((clientY - box.top) / m.lineH), clientX - box.left);
  };

  /**
   * Puts the field over the text's bounds: one spare cell for the caret, or in a note, the wrap
   * width.
   */
  const fit = () => {
    const e = edit;
    if (!e) return;
    const cam = renderer.getCamera();
    const dpr = renderer.getDpr();
    const m = metrics(e);
    const pad = m.isNote ? notePadding(e.scale) : 0;
    // Rounded to device pixels exactly as the renderer places world pixels.
    const k = cam.zoom * dpr;
    const left = canvas.offsetLeft + Math.round((e.x + pad - cam.x) * k) / dpr;
    const top = canvas.offsetTop + Math.round((e.y + pad - cam.y) * k) / dpr;
    // Laid out at least MIN_FIELD_FONT and scaled down to size.
    const font = m.smooth ? SMOOTH_FONT_SIZE * e.scale * cam.zoom : m.lineH * 0.75;
    const up = Math.max(1, MIN_FIELD_FONT / font);
    const s = area.style;
    s.left = marks.style.left = `${left}px`;
    s.top = marks.style.top = `${top}px`;
    s.width = `${m.boxWidth * up}px`;
    s.height = `${m.lineCount * m.lineH * up}px`;
    s.fontFamily = m.smooth ? canvasFontStack(m.smooth) : "monospace";
    s.fontSize = `${font * up}px`;
    s.lineHeight = `${m.lineH * up}px`;
    // For classic, monospace advance is 1ch so letter-spacing makes it exactly one glyph cell.
    s.letterSpacing = m.smooth
      ? "normal"
      : `calc(${GLYPH_WIDTH * e.scale * cam.zoom * up}px - 1ch)`;
    s.transform = up > 1 ? `scale(${1 / up})` : "";
    s.setProperty("--px", `${up}px`);
    area.scrollLeft = 0;
    area.scrollTop = 0;
    draw();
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
    const m = metrics(e);
    const { line, x } = m.caret(ends().focus);
    const box = area.getBoundingClientRect();
    const x0 = box.left + x;
    const y0 = box.top + line * m.lineH;
    const shift = (a0: number, a1: number, min: number, max: number) =>
      a1 > max - CARET_MARGIN
        ? a1 - (max - CARET_MARGIN)
        : a0 < min + CARET_MARGIN
          ? a0 - (min + CARET_MARGIN)
          : 0;
    const dx = shift(x0, x0 + m.caretAdvance, left, right);
    const dy = shift(y0, y0 + m.lineH, top, bottom);
    if (!dx && !dy) return;
    const cam = renderer.getCamera();
    renderer.setCamera({ ...cam, x: cam.x + dx / cam.zoom, y: cam.y + dy / cam.zoom });
  };

  /**
   * Moves the caret, or with Shift the selection's moving end, for the keys whose target depends on
   * line breaks: ArrowUp, ArrowDown, Home, End, and on a Mac ⌘← and ⌘→. Returns whether it did.
   */
  const lineKey = (e: Readonly<TextEdit>, event: KeyboardEvent) => {
    const mac = /Mac|iP/.test(navigator.platform);
    const { key, shiftKey, altKey, ctrlKey, metaKey } = event;
    const command = mac ? metaKey && !ctrlKey : false;
    const vertical = key === "ArrowUp" || key === "ArrowDown";
    const plain = !altKey && !ctrlKey && !metaKey;
    const home = key === "Home" || (command && !altKey && key === "ArrowLeft");
    const end = key === "End" || (command && !altKey && key === "ArrowRight");
    if (!(vertical && plain) && !((home || end) && (plain || command))) return false;
    const m = metrics(e);
    const { focus, fixed } = ends();
    const at = m.caret(focus);
    let to: number;
    if (vertical) {
      goal ??= at.x / m.zoom;
      const line = at.line + (key === "ArrowUp" ? -1 : 1);
      to = line < 0 ? 0 : line >= m.lineCount ? area.value.length : m.indexAt(line, goal * m.zoom);
    } else {
      to = m.indexAt(at.line, home ? 0 : Number.POSITIVE_INFINITY);
    }
    select(shiftKey ? fixed : to, to);
    return true;
  };

  area.addEventListener("input", () => {
    goal = undefined;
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
    } else if (edit && !event.isComposing && lineKey(edit, event)) {
      event.preventDefault();
      keepCaretVisible();
      return;
    }
    goal = undefined;
  });
  area.addEventListener("keyup", keepCaretVisible);
  // Taps and drags place the caret by the drawn layout, not the field's own.
  area.addEventListener("pointerdown", (event) => {
    const e = edit;
    if (!e || !event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    area.focus({ preventScroll: true });
    goal = undefined;
    const at = indexAtPoint(e, event.clientX, event.clientY);
    anchor = event.shiftKey ? ends().fixed : at;
    select(anchor, at);
    area.setPointerCapture(event.pointerId);
  });
  area.addEventListener("pointermove", (event) => {
    if (edit && anchor !== undefined && area.hasPointerCapture(event.pointerId)) {
      select(anchor, indexAtPoint(edit, event.clientX, event.clientY));
    }
  });
  const release = () => {
    if (anchor === undefined) return;
    anchor = undefined;
    keepCaretVisible();
  };
  area.addEventListener("pointerup", release);
  area.addEventListener("pointercancel", release);
  // A touch's own caret placement and callout would follow the field's layout.
  area.addEventListener("touchend", (event) => event.preventDefault());
  area.addEventListener("dblclick", (event) => {
    const e = edit;
    if (!e) return;
    event.preventDefault();
    const at = indexAtPoint(e, event.clientX, event.clientY);
    for (const s of words.segment(area.value)) {
      if (s.index + s.segment.length < at) continue;
      if (s.isWordLike) select(s.index, s.index + s.segment.length);
      break;
    }
  });
  area.addEventListener("select", draw);
  area.addEventListener("selectionchange", draw);
  document.addEventListener("selectionchange", draw);
  area.addEventListener("focus", draw);
  // Focus moving elsewhere in the page commits; the window losing focus does not. Size and color
  // apply to the text being edited, so pressing them keeps the focus here.
  area.addEventListener("blur", () => {
    draw();
    if (edit && document.hasFocus()) session.commit();
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (
        edit &&
        event.target instanceof Element &&
        event.target.closest(".options, .options-toggle, .tool[aria-expanded], .palette")
      ) {
        event.preventDefault();
      }
    },
    true,
  );
  window.visualViewport?.addEventListener("resize", keepCaretVisible);
  window.visualViewport?.addEventListener("scroll", keepCaretVisible);
  renderer.onCamera(fit);

  return {
    show(next) {
      const opening = !edit && next;
      if (edit?.font !== next?.font) goal = undefined;
      edit = next;
      if (!next) {
        area.hidden = true;
        marks.hidden = true;
        area.value = "";
        anchor = goal = undefined;
        if (document.activeElement === area) area.blur();
        // Undo any scroll the browser made to reveal the field above a keyboard.
        if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
        return;
      }
      if (opening) {
        area.value = next.text;
        area.hidden = false;
      }
      fit();
      if (opening) {
        area.focus({ preventScroll: true });
        area.setSelectionRange(area.value.length, area.value.length);
        draw();
        keepCaretVisible();
      }
    },
  };
}
