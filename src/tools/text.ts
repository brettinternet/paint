import type { Shape } from "../doc";
import { shapeBounds } from "../raster/shape";
import { clampScale, MAX_SCALE, MAX_TEXT, MIN_SCALE } from "../raster/text";
import { pixelIcon } from "../ui/icon";
import { getState, setState, setToolOption, subscribe } from "../ui/store";
import { colors, draft, option } from "./draw";
import { HIT_TOLERANCE } from "./hit";
import type { Tool, ToolOption } from "./registry";
import type { SelectHost } from "./select";

/** The text being edited: a new shape until it has an `id`. */
export type TextEdit = {
  id?: string;
  x: number;
  y: number;
  text: string;
  scale: number;
  stroke: number;
};

export type TextHost = Pick<SelectHost, "doc" | "zoom" | "query" | "setHidden" | "setDrafts"> & {
  /** Shows the editor over `edit`, or hides it. */
  setEditor(edit: Readonly<TextEdit> | undefined): void;
};

const blank = ".".repeat(16);

export const textScale: ToolOption = {
  key: "scale",
  label: "Text size",
  default: MIN_SCALE,
  choices: Array.from({ length: MAX_SCALE - MIN_SCALE + 1 }, (_, i) => ({
    value: MIN_SCALE + i,
    label: `${MIN_SCALE + i}×`,
  })),
};

const shapeOf = (e: TextEdit) => ({
  type: "text" as const,
  x: e.x,
  y: e.y,
  text: e.text,
  scale: e.scale,
  stroke: e.stroke,
});

/**
 * Tap to place a text editor, or tap existing text to edit it. The editor (a DOM text field, see
 * ui/text-editor.ts) reports keystrokes with `input` while the rasterizer draws the text as a
 * draft; `commit` writes it in one transaction and `cancel` writes nothing. Empty text writes
 * nothing, and deletes the shape it was editing.
 */
export function textTool(host: TextHost) {
  let edit: TextEdit | undefined;
  /** The committed shape being edited, hidden while its draft stands in. */
  let original: Shape | undefined;
  let pressed = false;
  /** Whether the press began while editing, so its release only commits. */
  let wasEditing = false;
  let primary = getState().primary;

  const show = () => {
    const e = edit;
    host.setDrafts(e?.text ? [draft(shapeOf(e))] : []);
    host.setEditor(e && { ...e });
  };

  const close = () => {
    edit = undefined;
    if (original) host.setHidden(new Set());
    original = undefined;
    show();
  };

  const open = (next: TextEdit, shape?: Shape) => {
    edit = next;
    original = shape;
    primary = getState().primary;
    if (shape) host.setHidden(new Set([shape.id]));
    if (option<number>("text", textScale) !== next.scale) {
      setToolOption("text", textScale.key, next.scale);
    }
    show();
  };

  const commit = () => {
    const e = edit;
    if (!e) return;
    const { doc } = host;
    const empty = !e.text.trim();
    if (original) {
      const o = original;
      if (empty) doc.remove(o.id);
      else if (o.text !== e.text || o.scale !== e.scale || o.stroke !== e.stroke) {
        doc.patch(o.id, { text: e.text, scale: e.scale, stroke: e.stroke });
      }
    } else if (!empty) {
      doc.add(shapeOf(e));
    }
    close();
  };

  /** Opens `shape` for editing, committing any edit in progress. */
  const reopen = (shape: Shape) => {
    commit();
    if (getState().tool !== "text") setState({ tool: "text" });
    open(
      {
        id: shape.id,
        x: shape.x,
        y: shape.y,
        text: shape.text ?? "",
        scale: clampScale(shape.scale),
        stroke: shape.stroke ?? 0,
      },
      shape,
    );
  };

  /** The topmost text whose glyph cells are within `radius` of world point (x, y). */
  const textAt = (x: number, y: number, radius: number) =>
    host
      .query({
        x0: Math.floor(x - radius),
        y0: Math.floor(y - radius),
        x1: Math.floor(x + radius) + 1,
        y1: Math.floor(y + radius) + 1,
      })
      .findLast((s) => {
        const b = s.type === "text" && shapeBounds(s);
        return (
          b && x >= b.x0 - radius && x < b.x1 + radius && y >= b.y0 - radius && y < b.y1 + radius
        );
      });

  // Leaving the tool commits; size and color changes apply to the text being edited.
  subscribe(() => {
    const e = edit;
    if (!e) return;
    const state = getState();
    if (state.tool !== "text") {
      commit();
      return;
    }
    const scale = option<number>("text", textScale);
    if (scale === e.scale && state.primary === primary) return;
    if (state.primary !== primary) e.stroke = primary = state.primary;
    e.scale = scale;
    show();
  });

  const tool: Tool = {
    id: "text",
    label: "Text",
    shortcut: "T",
    options: [textScale],
    icon: pixelIcon([
      blank,
      blank,
      ".......kk.......",
      ".......kk.......",
      "......kkkk......",
      "......k.kk......",
      ".....kk..kk.....",
      ".....k...kk.....",
      "....kk....kk....",
      "....kkkkkkkk....",
      "...kk......kk...",
      "...k.......kk...",
      ".kkkk.....kkkkk.",
      blank,
      blank,
      blank,
    ]),
    down(event) {
      pressed = event.button !== "eraser";
      wasEditing = edit !== undefined;
    },
    // Acting on release, so a pinch that starts with this finger changes nothing.
    up(event) {
      if (!pressed) return;
      pressed = false;
      if (edit || wasEditing) {
        commit();
        return;
      }
      const radius = HIT_TOLERANCE[event.pointer] / host.zoom();
      const hit = textAt(event.x + 0.5, event.y + 0.5, radius);
      if (hit) {
        reopen(hit);
        return;
      }
      open({
        x: event.x,
        y: event.y,
        text: "",
        scale: option<number>("text", textScale),
        stroke: colors(event).act,
      });
    },
    cancel() {
      pressed = false;
    },
  };

  return {
    tool,
    /** The editor's text changed. */
    input(text: string) {
      if (!edit) return;
      edit.text = text.slice(0, MAX_TEXT);
      show();
    },
    commit,
    cancel: close,
    reopen,
  };
}
