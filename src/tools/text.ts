import type { Shape, TextFont } from "../doc";
import { noteOf, shapeBounds } from "../raster/shape";
import {
  clampFont,
  clampScale,
  isSmoothFont,
  MAX_SCALE,
  MAX_TEXT,
  MIN_SCALE,
} from "../raster/text";
import { pixelIcon } from "../ui/icon";
import { getState, type OptionValue, setState, setToolOption, subscribe } from "../ui/store";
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
  /** Smooth system font; omitted means the bundled classic bitmap font. */
  font?: TextFont;
  /** A sticky note's card color and wrap width; plain text has neither. */
  fill?: number;
  w?: number;
};

export type TextHost = Pick<SelectHost, "doc" | "zoom" | "query" | "setHidden" | "setDrafts"> & {
  /** Shows the editor over `edit`, or hides it. */
  setEditor(edit: Readonly<TextEdit> | undefined): void;
};

const blank = ".".repeat(16);

export const textFont: ToolOption = {
  key: "font",
  label: "Font",
  default: "classic",
  choices: [
    { value: "classic", label: "Classic" },
    { value: "sans", label: "Sans" },
    { value: "serif", label: "Serif" },
    { value: "mono", label: "Mono" },
  ],
};

export const textScale: ToolOption = {
  key: "scale",
  label: "Text size",
  default: MIN_SCALE,
  choices: Array.from({ length: MAX_SCALE - MIN_SCALE + 1 }, (_, i) => ({
    value: MIN_SCALE + i,
    label: `${MIN_SCALE + i}×`,
  })),
};

/** The Card option's value for plain text. */
const PLAIN = -1;

/** Plain, then the light palette colors as note cards, yellow first. */
export const textCard: ToolOption = {
  key: "card",
  label: "Card",
  default: PLAIN,
  choices: [
    { value: PLAIN, label: "Plain" },
    ...(
      [
        [11, "Yellow"],
        [13, "Cyan"],
        [12, "Lime"],
        [15, "Magenta"],
        [8, "White"],
        [9, "Silver"],
      ] as const
    ).map(([color, label]) => ({ value: color, label, color })),
  ],
};

/** Whether the options make notes. */
const onCard = (values: Readonly<Record<string, OptionValue>>) =>
  values[textCard.key] !== undefined && values[textCard.key] !== PLAIN;

/** A note's wrap width in world px. */
export const textWidth: ToolOption = {
  key: "w",
  label: "Note width",
  default: 160,
  shown: onCard,
  choices: [
    { value: 96, label: "S" },
    { value: 160, label: "M" },
    { value: 240, label: "L" },
  ],
};

/** On, a new note's commit stays in Text instead of selecting the note in Select. */
export const textKeep: ToolOption = {
  key: "keep",
  label: "Stay in text",
  default: 0,
  toggle: true,
  shown: onCard,
  choices: [
    { value: 0, label: "Return to select" },
    {
      value: 1,
      label: "Stay in text",
      icon: pixelIcon([
        blank,
        ".....kkkkkk.....",
        ".....krrrrk.....",
        ".....krrrrk.....",
        ".....krrrrk.....",
        "....kkkkkkkk....",
        "...krrrrrrrrk...",
        "...kkkkkkkkkk...",
        ".......kk.......",
        ".......kk.......",
        ".......kk.......",
        ".......kk.......",
        "........k.......",
        "........k.......",
        blank,
        blank,
      ]),
    },
  ],
};

/** The font the options give: omitted for the default Classic bitmap font. */
function fontOption(): Pick<TextEdit, "font"> {
  const font = clampFont(option<string>("text", textFont));
  return isSmoothFont(font) ? { font } : {};
}

/** The card and width the options give: none for Plain. */
function cardOption(): Pick<TextEdit, "fill" | "w"> {
  const fill = option<number>("text", textCard);
  return fill === PLAIN ? {} : { fill, w: option<number>("text", textWidth) };
}

const shapeOf = (e: TextEdit) => ({
  type: "text" as const,
  x: e.x,
  y: e.y,
  text: e.text,
  scale: e.scale,
  stroke: e.stroke,
  ...(isSmoothFont(e.font) ? { font: e.font } : {}),
  ...(e.fill !== undefined && e.w !== undefined ? { fill: e.fill, w: e.w } : {}),
});

/**
 * Tap to place a text editor, or tap existing text to edit it. The editor (a DOM text field, see
 * ui/text-editor.ts) reports keystrokes with `input` while the rasterizer draws the text as a
 * draft; `commit` writes it in one transaction and `cancel` writes nothing. Empty text writes
 * nothing, and deletes the shape it was editing. Text opened from Select (`reopen`) goes back to
 * Select with it selected when the edit ends, and so does a new note unless Stay in text is on.
 */
export function textTool(host: TextHost) {
  let edit: TextEdit | undefined;
  /** The committed shape being edited, hidden while its draft stands in. */
  let original: Shape | undefined;
  let pressed = false;
  /** Whether the press began while editing, so its release only commits. */
  let wasEditing = false;
  /** Whether the edit was opened from Select, so it ends back there. */
  let fromSelect = false;
  let primary = getState().primary;

  const show = () => {
    const e = edit;
    // An empty note still shows its card.
    host.setDrafts(e && (e.text || e.fill !== undefined) ? [draft(shapeOf(e))] : []);
    host.setEditor(e && { ...e });
  };

  /** Puts the text being edited on a card, or takes it off, as the options say. */
  const setCard = (e: TextEdit) => {
    const card = cardOption();
    delete e.fill;
    delete e.w;
    Object.assign(e, card);
  };

  /** Ends the edit, then selects `id` in Select if the edit came from there or made a new note. */
  const close = (id = original?.id) => {
    const back =
      fromSelect || (id !== undefined && !original && option<number>("text", textKeep) !== 1);
    edit = undefined;
    if (original) host.setHidden(new Set());
    original = undefined;
    fromSelect = false;
    show();
    // Not when the edit ended because another tool was chosen.
    const { tool } = getState();
    if (!back || (tool !== "text" && tool !== "select")) return;
    setState({ tool: "select", selection: id !== undefined && host.doc.get(id) ? [id] : [] });
  };

  const open = (next: TextEdit, shape?: Shape) => {
    // The options show the text's own font, size, and card; set while no edit is open to follow them.
    const font = clampFont(next.font);
    if (option<string>("text", textFont) !== font) setToolOption("text", textFont.key, font);
    if (option<number>("text", textScale) !== next.scale) {
      setToolOption("text", textScale.key, next.scale);
    }
    const card = next.fill ?? PLAIN;
    if (option<number>("text", textCard) !== card) setToolOption("text", textCard.key, card);
    if (next.w !== undefined && option<number>("text", textWidth) !== next.w) {
      setToolOption("text", textWidth.key, next.w);
    }
    edit = next;
    original = shape;
    primary = getState().primary;
    if (shape) host.setHidden(new Set([shape.id]));
    show();
  };

  const commit = () => {
    const e = edit;
    if (!e) return;
    const { doc } = host;
    const empty = !e.text.trim();
    if (original) {
      const o = original;
      const n = noteOf(o);
      // Fields are left alone unless the card or font changed: Plain / Classic remove them.
      const card = n?.fill !== e.fill || n?.w !== e.w ? { fill: e.fill, w: e.w } : {};
      const oldFont = clampFont(o.font);
      const newFont = clampFont(e.font);
      const font = oldFont !== newFont ? { font: isSmoothFont(newFont) ? newFont : undefined } : {};
      if (empty) doc.remove(o.id);
      else if (
        o.text !== e.text ||
        o.scale !== e.scale ||
        o.stroke !== e.stroke ||
        "w" in card ||
        "font" in font
      ) {
        doc.patch(o.id, { text: e.text, scale: e.scale, stroke: e.stroke, ...font, ...card });
      }
    } else if (!empty) {
      const id = doc.add(shapeOf(e));
      // Only a new note goes on to Select.
      close(e.fill !== undefined ? id : undefined);
      return;
    }
    close();
  };

  /** Opens `shape` for editing, committing any edit in progress. */
  const openShape = (shape: Shape) => {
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
        ...(isSmoothFont(shape.font) ? { font: shape.font } : {}),
        ...noteOf(shape),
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

  // Leaving the tool commits; font, size, color, and card changes apply to the text being edited.
  subscribe(() => {
    const e = edit;
    if (!e) return;
    const state = getState();
    if (state.tool !== "text") {
      commit();
      return;
    }
    const font = fontOption();
    const scale = option<number>("text", textScale);
    const card = cardOption();
    if (
      font.font === e.font &&
      scale === e.scale &&
      state.primary === primary &&
      card.fill === e.fill &&
      card.w === e.w
    ) {
      return;
    }
    if (state.primary !== primary) e.stroke = primary = state.primary;
    delete e.font;
    Object.assign(e, font);
    e.scale = scale;
    setCard(e);
    show();
  });

  const tool: Tool = {
    id: "text",
    label: "Text",
    shortcut: "T",
    options: [textFont, textScale, textCard, textWidth, textKeep],
    lock: textKeep,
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
        openShape(hit);
        return;
      }
      open({
        x: event.x,
        y: event.y,
        text: "",
        scale: option<number>("text", textScale),
        stroke: colors(event).act,
        ...fontOption(),
        ...cardOption(),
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
    cancel: () => {
      if (edit) close();
    },
    /** Opens `shape` for editing from Select, which the edit returns to when it ends. */
    reopen(shape: Shape) {
      openShape(shape);
      fromSelect = true;
    },
  };
}
