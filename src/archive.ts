import {
  type NewShape,
  type PaintDoc,
  regroup,
  SCHEMA_VERSION,
  SHAPE_KEYS,
  type Shape,
  validateShape,
} from "./doc";
import { DEFAULT_BACKGROUND, PALETTE } from "./palette";
import { decodeSpans } from "./raster/fill";
import { GLYPH_HEIGHT } from "./raster/glyphs";
import { detectImageMime, isValidImageBytes } from "./raster/image";
import { exportBounds } from "./raster/png";
import { EMPTY, forEachSprayDot, tipOffset } from "./raster/raster";
import { arrowHeads, noteOf, SPRAY_SIZES, shapeTip, unionBounds } from "./raster/shape";
import { getSticker, stickerScale } from "./raster/stickers";
import {
  clampFont,
  clampScale,
  FONT_STACKS,
  isSmoothFont,
  MAX_TEXT,
  NOTE_SHADOW,
  noteLayout,
  notePadding,
  SMOOTH_BASELINE,
  SMOOTH_FONT_SIZE,
} from "./raster/text";

// Self-contained vector document archiving (.paint.svg and .paint.json). An exported .paint.svg is
// a standalone vector SVG for viewing and editing outside Paint, with the lossless scene graph
// embedded in `<metadata><paint:doc>`. On upload, only the metadata JSON is read — the SVG is never
// mounted into the live DOM.

export const ARCHIVE_NS = "https://brett.cloud/paint/v1";
export const MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;

export type ArchiveResult =
  { ok: true; shapes: NewShape[]; bg?: number } | { ok: false; error: string };

const hexOf = (index: number | undefined): string | undefined =>
  index !== undefined && Number.isInteger(index) && index >= 0 && index < PALETTE.length
    ? (PALETTE[index] as { hex: string }).hex
    : undefined;

const strokeWidth = (shape: Shape) => Math.min(Math.max(Math.round(shape.width ?? 1), 1), 5);
const sizeStep = (shape: Shape) => Math.min(Math.max(Math.round(shape.size ?? 1), 1), 3);

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function base64ToBytes(text: string): Uint8Array | undefined {
  if (text.length % 4 !== 0 || !BASE64_RE.test(text)) return undefined;
  try {
    const binary = atob(text);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return undefined;
  }
}

/** Strips XML 1.0 illegal control characters and escapes markup delimiters. */
function escapeXml(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      continue;
    }
    const ch = text[i] as string;
    if (ch === "&") out += "&amp;";
    else if (ch === "<") out += "&lt;";
    else if (ch === ">") out += "&gt;";
    else if (ch === '"') out += "&quot;";
    else if (ch === "'") out += "&apos;";
    else out += ch;
  }
  return out;
}

/** One shape as an archive record: `type`, then every stored field but `z`, bytes in base64. */
export function encodeArchiveShape(shape: Shape): Record<string, unknown> {
  const out: Record<string, unknown> = { type: shape.type };
  for (const key of SHAPE_KEYS) {
    if (key === "z") continue;
    const value = shape[key];
    if (value === undefined) continue;
    out[key] =
      (key === "spans" || key === "image") && value instanceof Uint8Array
        ? bytesToBase64(value)
        : value;
  }
  return out;
}

/** Serializes `shapes` (in stacking order) into the lossless `{ v, bg?, shapes }` JSON string. */
export function encodeArchiveJson(shapes: readonly Shape[], bg = DEFAULT_BACKGROUND): string {
  const serialized = shapes.map(encodeArchiveShape);
  const payload =
    bg !== DEFAULT_BACKGROUND && hexOf(bg) !== undefined
      ? { v: SCHEMA_VERSION, bg, shapes: serialized }
      : { v: SCHEMA_VERSION, shapes: serialized };
  return JSON.stringify(payload);
}

type RectRun = { x: number; y: number; w: number; h: number };

/**
 * Merges consecutive rows with identical `[start, end)` horizontal runs into taller rectangles,
 * emitting compact SVG path commands (`M x y h w v h h -w z`).
 */
function runsToPath(
  originX: number,
  originY: number,
  rowCount: number,
  rowRuns: (row: number) => readonly [number, number][],
  scale = 1,
): string {
  const active = new Map<string, RectRun>();
  const finished: RectRun[] = [];
  for (let row = 0; row < rowCount; row++) {
    const next = new Map<string, RectRun>();
    for (const [start, end] of rowRuns(row)) {
      const key = `${start},${end}`;
      const existing = active.get(key);
      if (existing) {
        existing.h += 1;
        next.set(key, existing);
        active.delete(key);
      } else {
        next.set(key, { x: start, y: row, w: end - start, h: 1 });
      }
    }
    for (const run of active.values()) finished.push(run);
    active.clear();
    for (const [k, v] of next) active.set(k, v);
  }
  for (const run of active.values()) finished.push(run);

  let d = "";
  for (const r of finished) {
    const rx = originX + r.x * scale;
    const ry = originY + r.y * scale;
    const rw = r.w * scale;
    const rh = r.h * scale;
    d += `M${rx} ${ry}h${rw}v${rh}h${-rw}z`;
  }
  return d;
}

function shapeToSvg(shape: Shape): string {
  switch (shape.type) {
    case "rect": {
      const w = shape.w ?? 0;
      const h = shape.h ?? 0;
      if (w <= 0 || h <= 0) return "";
      const stroke = hexOf(shape.stroke);
      const fill = hexOf(shape.fill);
      if (!stroke && !fill) return "";
      if (!stroke) {
        return `<rect x="${shape.x}" y="${shape.y}" width="${w}" height="${h}" fill="${fill}"/>`;
      }
      const sw = strokeWidth(shape);
      if (2 * sw >= Math.min(w, h)) {
        return `<rect x="${shape.x}" y="${shape.y}" width="${w}" height="${h}" fill="${stroke}"/>`;
      }
      return `<rect x="${shape.x + sw / 2}" y="${shape.y + sw / 2}" width="${w - sw}" height="${h - sw}" fill="${fill ?? "none"}" stroke="${stroke}" stroke-width="${sw}"/>`;
    }
    case "ellipse": {
      const w = shape.w ?? 0;
      const h = shape.h ?? 0;
      if (w <= 0 || h <= 0) return "";
      const stroke = hexOf(shape.stroke);
      const fill = hexOf(shape.fill);
      if (!stroke && !fill) return "";
      const cx = shape.x + w / 2;
      const cy = shape.y + h / 2;
      if (!stroke) {
        return `<ellipse cx="${cx}" cy="${cy}" rx="${w / 2}" ry="${h / 2}" fill="${fill}"/>`;
      }
      const sw = strokeWidth(shape);
      if (2 * sw >= Math.min(w, h)) {
        return `<ellipse cx="${cx}" cy="${cy}" rx="${w / 2}" ry="${h / 2}" fill="${stroke}"/>`;
      }
      return `<ellipse cx="${cx}" cy="${cy}" rx="${(w - sw) / 2}" ry="${(h - sw) / 2}" fill="${fill ?? "none"}" stroke="${stroke}" stroke-width="${sw}"/>`;
    }
    case "line":
    case "path": {
      const c = hexOf(shape.stroke);
      const p = shape.points;
      if (!c || !p || p.length < 2) return "";
      if (shape.type === "path" && shape.brush === "spray") {
        const { radius, dots } = SPRAY_SIZES[sizeStep(shape) - 1] as {
          radius: number;
          dots: number;
        };
        const seen = new Set<string>();
        let d = "";
        forEachSprayDot(shape.x, shape.y, p, (shape.seed ?? 0) | 0, radius, dots, (px, py) => {
          const key = `${px},${py}`;
          if (seen.has(key)) return;
          seen.add(key);
          d += `M${px} ${py}h1v1h-1z`;
        });
        return d ? `<path fill="${c}" d="${d}"/>` : "";
      }
      const { tip, size } = shapeTip(shape);
      const arrow = arrowHeads(shape);
      if (arrow) {
        const seg = `<line x1="${arrow.from[0] + 0.5}" y1="${arrow.from[1] + 0.5}" x2="${arrow.to[0] + 0.5}" y2="${arrow.to[1] + 0.5}" stroke="${c}" stroke-width="${size}" stroke-linecap="square"/>`;
        const heads = arrow.heads
          .map(
            ([tx, ty, x1, y1, x2, y2]) =>
              `<polygon points="${tx + 0.5},${ty + 0.5} ${x1 + 0.5},${y1 + 0.5} ${x2 + 0.5},${y2 + 0.5}" fill="${c}"/>`,
          )
          .join("");
        return `<g>${seg}${heads}</g>`;
      }
      if (p.length < 4) {
        const px = shape.x + (p[0] as number);
        const py = shape.y + (p[1] as number);
        if (tip === "round" && size > 1) {
          return `<circle cx="${px + 0.5}" cy="${py + 0.5}" r="${size / 2}" fill="${c}"/>`;
        }
        const o = tipOffset(size);
        return `<rect x="${px + o}" y="${py + o}" width="${size}" height="${size}" fill="${c}"/>`;
      }
      const cap = tip === "round" ? "round" : "square";
      const join = tip === "round" ? "round" : "miter";
      if (shape.type === "line" && p.length === 4) {
        return `<line x1="${shape.x + (p[0] as number) + 0.5}" y1="${shape.y + (p[1] as number) + 0.5}" x2="${shape.x + (p[2] as number) + 0.5}" y2="${shape.y + (p[3] as number) + 0.5}" stroke="${c}" stroke-width="${size}" stroke-linecap="${cap}"/>`;
      }
      const pts: string[] = [];
      for (let i = 0; i + 1 < p.length; i += 2) {
        pts.push(`${shape.x + (p[i] as number) + 0.5},${shape.y + (p[i + 1] as number) + 0.5}`);
      }
      return `<polyline fill="none" stroke="${c}" stroke-width="${size}" stroke-linecap="${cap}" stroke-linejoin="${join}" points="${pts.join(" ")}"/>`;
    }
    case "fill": {
      const c = hexOf(shape.fill);
      const w = shape.w ?? 0;
      const h = shape.h ?? 0;
      if (!c || w <= 0 || h <= 0 || !(shape.spans instanceof Uint8Array)) return "";
      const { rows, runs } = decodeSpans(shape.spans, w, h);
      if (runs.length === 0) return "";
      const d = runsToPath(shape.x, shape.y, rows.length - 1, (row) => {
        const out: [number, number][] = [];
        for (let k = rows[row] as number; k < (rows[row + 1] as number); k += 2) {
          out.push([runs[k] as number, runs[k + 1] as number]);
        }
        return out;
      });
      return d ? `<path fill="${c}" d="${d}"/>` : "";
    }
    case "text": {
      const c = hexOf(shape.stroke);
      if (!c || typeof shape.text !== "string") return "";
      const k = clampScale(shape.scale);
      const font = clampFont(shape.font);
      const smooth = isSmoothFont(font);
      const cellH = GLYPH_HEIGHT * k;
      const fontFamily = smooth ? escapeXml(FONT_STACKS[font]) : "monospace";
      const fontSize = smooth ? SMOOTH_FONT_SIZE * k : cellH;
      const baseline = smooth ? Math.round(SMOOTH_BASELINE * k * 10) / 10 : Math.round(cellH * 0.8);
      const n = noteOf(shape);
      if (n) {
        const card = noteLayout(shape.text, n.w, k, font);
        const pad = notePadding(k);
        const fillHex = hexOf(n.fill) ?? "#ffffff";
        const shadow = `<rect x="${shape.x + NOTE_SHADOW}" y="${shape.y + NOTE_SHADOW}" width="${card.width}" height="${card.height}" fill="#808080"/>`;
        const body = `<rect x="${shape.x + 0.5}" y="${shape.y + 0.5}" width="${card.width - 1}" height="${card.height - 1}" fill="${fillHex}" stroke="#808080" stroke-width="1"/>`;
        const tspans = card.lines
          .map(
            (clusters, row) =>
              `<tspan x="${shape.x + pad}" y="${shape.y + pad + row * cellH + baseline}">${escapeXml(clusters.join(""))}</tspan>`,
          )
          .join("");
        const label = `<text font-family="${fontFamily}" font-size="${fontSize}" fill="${c}" xml:space="preserve">${tspans}</text>`;
        return `<g>${shadow}${body}${label}</g>`;
      }
      const lines = shape.text.slice(0, MAX_TEXT).split("\n");
      const tspans = lines
        .map(
          (line, row) =>
            `<tspan x="${shape.x}" y="${shape.y + row * cellH + baseline}">${escapeXml(line)}</tspan>`,
        )
        .join("");
      return `<text font-family="${fontFamily}" font-size="${fontSize}" fill="${c}" xml:space="preserve">${tspans}</text>`;
    }
    case "sticker": {
      const s = getSticker(shape.sticker);
      if (!s) return "";
      const k = stickerScale(shape.scale);
      const frame = s.frames[0] as Uint8Array;
      const byColor = new Map<number, [number, number][][]>();
      for (let row = 0; row < s.height; row++) {
        for (let col = 0; col < s.width; ) {
          const color = frame[row * s.width + col] as number;
          let end = col + 1;
          while (end < s.width && frame[row * s.width + end] === color) end++;
          if (color !== EMPTY) {
            let rows = byColor.get(color);
            if (!rows) {
              rows = Array.from({ length: s.height }, () => []);
              byColor.set(color, rows);
            }
            (rows[row] as [number, number][]).push([col, end]);
          }
          col = end;
        }
      }
      const paths: string[] = [];
      for (const [color, rows] of byColor) {
        const hex = hexOf(color);
        if (!hex) continue;
        const d = runsToPath(shape.x, shape.y, s.height, (row) => rows[row] ?? [], k);
        if (d) paths.push(`<path fill="${hex}" d="${d}"/>`);
      }
      return paths.length ? `<g>${paths.join("")}</g>` : "";
    }
    case "image": {
      const w = shape.w ?? 0;
      const h = shape.h ?? 0;
      if (w <= 0 || h <= 0 || !isValidImageBytes(shape.image)) return "";
      const mime = detectImageMime(shape.image);
      if (!mime) return "";
      return `<image x="${shape.x}" y="${shape.y}" width="${w}" height="${h}" href="data:${mime};base64,${bytesToBase64(shape.image)}" preserveAspectRatio="none"/>`;
    }
  }
}

/**
 * Encodes `shapes` (in stacking order) as a standalone `.paint.svg` vector archive: viewable in any
 * SVG renderer and losslessly restorable from its embedded `<metadata>` payload.
 */
export function encodeSvg(shapes: readonly Shape[], bg = DEFAULT_BACKGROUND): string {
  const b = exportBounds(shapes) ?? { x0: 0, y0: 0, x1: 16, y1: 16 };
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  const bgHex = hexOf(bg) ?? "#ffffff";
  const json = encodeArchiveJson(shapes, bg).replaceAll("]]>", "]]]]><![CDATA[>");
  const body = shapes.map(shapeToSvg).filter(Boolean).join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x0} ${b.y0} ${w} ${h}" width="${w}" height="${h}">` +
    `<metadata><paint:doc xmlns:paint="${ARCHIVE_NS}"><![CDATA[${json}]]></paint:doc></metadata>` +
    `<rect x="${b.x0}" y="${b.y0}" width="${w}" height="${h}" fill="${bgHex}"/>` +
    `<g shape-rendering="crispEdges">${body}</g>` +
    "</svg>"
  );
}

function unescapeXmlEntities(text: string): string {
  return text.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_, entity: string) => {
    switch (entity) {
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "amp":
        return "&";
      case "quot":
        return '"';
      case "apos":
        return "'";
      default: {
        const code =
          entity[1] === "x"
            ? Number.parseInt(entity.slice(2), 16)
            : Number.parseInt(entity.slice(1), 10);
        const validXmlCode =
          code === 0x09 ||
          code === 0x0a ||
          code === 0x0d ||
          (code >= 0x20 && code <= 0xd7ff) ||
          (code >= 0xe000 && code <= 0xfffd) ||
          (code >= 0x10000 && code <= 0x10ffff);
        return Number.isInteger(code) && validXmlCode ? String.fromCodePoint(code) : "";
      }
    }
  });
}

/**
 * Pure, DOM-free extraction of the `<paint:doc>` metadata payload from an SVG string (used when
 * `DOMParser` is unavailable, e.g. headless unit tests). Verifies basic SVG structure and extracts
 * CDATA / entity-encoded text safely without touching any live DOM.
 */
function extractSvgMetadataPure(svg: string): string | undefined {
  if (!/<svg[\s>]/i.test(svg) || !/<\/svg\s*>/i.test(svg)) return undefined;
  const match =
    /<paint:doc\b[^>]*\bxmlns:paint\s*=\s*(?:"https:\/\/brett\.cloud\/paint\/v1"|'https:\/\/brett\.cloud\/paint\/v1')[^>]*>([\s\S]*?)<\/paint:doc\s*>/.exec(
      svg,
    ) ??
    /<doc\b[^>]*\bxmlns\s*=\s*(?:"https:\/\/brett\.cloud\/paint\/v1"|'https:\/\/brett\.cloud\/paint\/v1')[^>]*>([\s\S]*?)<\/doc\s*>/.exec(
      svg,
    );
  if (!match) return undefined;
  const inner = match[1] as string;
  if (!inner.includes("<![CDATA[")) {
    // Reject unexpected nested markup inside the JSON payload.
    if (inner.includes("<")) return undefined;
    return unescapeXmlEntities(inner);
  }
  let out = "";
  let pos = 0;
  while (pos < inner.length) {
    const start = inner.indexOf("<![CDATA[", pos);
    if (start < 0) {
      const tail = inner.slice(pos);
      if (tail.includes("<")) return undefined;
      out += unescapeXmlEntities(tail);
      break;
    }
    const before = inner.slice(pos, start);
    if (before.includes("<")) return undefined;
    out += unescapeXmlEntities(before);
    const end = inner.indexOf("]]>", start + 9);
    if (end < 0) return undefined;
    out += inner.slice(start + 9, end);
    pos = end + 3;
  }
  return out;
}

function extractSvgMetadata(
  svg: string,
): { ok: true; json: string } | { ok: false; error: string } {
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
    if (doc.getElementsByTagName("parsererror").length > 0) {
      return { ok: false, error: "Malformed SVG file" };
    }
    if (doc.documentElement.localName !== "svg") {
      return { ok: false, error: "Not a Paint archive" };
    }
    const node = doc.getElementsByTagNameNS(ARCHIVE_NS, "doc")[0];
    if (!node || typeof node.textContent !== "string") {
      return { ok: false, error: "Not a Paint archive" };
    }
    return { ok: true, json: node.textContent };
  }
  const json = extractSvgMetadataPure(svg);
  if (json === undefined) return { ok: false, error: "Not a Paint archive" };
  return { ok: true, json };
}

function parseJsonPayload(text: string): ArchiveResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "Malformed archive data" };
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "Not a Paint archive" };
  }
  const { v, bg, shapes } = data as { v?: unknown; bg?: unknown; shapes?: unknown };
  if (v !== SCHEMA_VERSION) {
    return { ok: false, error: "Unsupported archive version" };
  }
  if (
    bg !== undefined &&
    (typeof bg !== "number" || !Number.isInteger(bg) || bg < 0 || bg >= PALETTE.length)
  ) {
    return { ok: false, error: "Invalid background color in archive" };
  }
  if (!Array.isArray(shapes)) {
    return { ok: false, error: "Not a Paint archive" };
  }
  const out: NewShape[] = [];
  for (const item of shapes) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { ok: false, error: "Invalid shape in archive" };
    }
    const record: Record<string, unknown> = { ...(item as Record<string, unknown>) };
    if ("spans" in record) {
      if (typeof record.spans !== "string") {
        return { ok: false, error: "Invalid fill data in archive" };
      }
      const bytes = base64ToBytes(record.spans);
      if (!bytes) return { ok: false, error: "Corrupt fill data in archive" };
      record.spans = bytes;
    }
    if ("image" in record) {
      if (typeof record.image !== "string") {
        return { ok: false, error: "Invalid image data in archive" };
      }
      const bytes = base64ToBytes(record.image);
      if (!bytes) return { ok: false, error: "Corrupt image data in archive" };
      record.image = bytes;
    }
    const shape = validateShape(record);
    if (!shape) return { ok: false, error: "Invalid or out-of-bounds shape in archive" };
    out.push(shape);
  }
  return bg !== undefined ? { ok: true, shapes: out, bg } : { ok: true, shapes: out };
}

/**
 * Parses a `.paint.svg` or `.paint.json` archive into validated `NewShape` entries, enforcing the
 * file size cap and data-model bounds without ever mounting SVG into the live DOM.
 */
export function parseArchive(input: string | Uint8Array): ArchiveResult {
  let text: string;
  if (input instanceof Uint8Array) {
    if (input.byteLength > MAX_ARCHIVE_BYTES) return { ok: false, error: "Archive is too large" };
    text = new TextDecoder().decode(input);
  } else {
    // Fast-path byte-length bound without double-allocating when clearly over the limit.
    if (input.length > MAX_ARCHIVE_BYTES) return { ok: false, error: "Archive is too large" };
    if (input.length * 3 > MAX_ARCHIVE_BYTES) {
      if (new TextEncoder().encode(input).byteLength > MAX_ARCHIVE_BYTES) {
        return { ok: false, error: "Archive is too large" };
      }
    }
    text = input;
  }

  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (!trimmed) return { ok: false, error: "Archive is empty" };
  if (trimmed.startsWith("{")) return parseJsonPayload(trimmed);
  if (trimmed.startsWith("<")) {
    const meta = extractSvgMetadata(trimmed);
    if (!meta.ok) return meta;
    return parseJsonPayload(meta.json);
  }
  return { ok: false, error: "Not a Paint archive" };
}

/**
 * Inserts archived `shapes` into `doc` in one undoable batch, with fresh IDs and group IDs stacked
 * above existing shapes. When `center` is supplied, shifts the group so its bounding box centers on
 * `center`; otherwise keeps original world coordinates. Returns the IDs that survived doc limits.
 */
export function placeArchiveShapes(
  doc: PaintDoc,
  shapes: readonly NewShape[],
  center?: readonly [number, number],
): string[] {
  if (shapes.length === 0) return [];
  let dx = 0;
  let dy = 0;
  if (center) {
    const bounds = unionBounds(shapes.map((s, i) => ({ ...s, id: "", z: i })));
    if (bounds) {
      dx = Math.round(center[0] - (bounds.x0 + bounds.x1) / 2);
      dy = Math.round(center[1] - (bounds.y0 + bounds.y1) / 2);
    }
  }
  const ids: string[] = [];
  doc.batch(() => {
    for (const shape of regroup(shapes)) {
      ids.push(doc.add(dx || dy ? { ...shape, x: shape.x + dx, y: shape.y + dy } : shape));
    }
  });
  return ids.filter((id) => doc.get(id) !== undefined);
}
