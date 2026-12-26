import type { NewShape } from "../doc";
import { getSticker, STICKERS, stickerScale } from "../raster/stickers";
import { textSize } from "../raster/text";
import { paletteIcon, pixelIcon } from "../ui/icon";
import { getState, setToolOption, subscribe } from "../ui/store";
import { colors, type DrawHost, draft, option } from "./draw";
import type { Tool, ToolOption } from "./registry";

export type StampHost = DrawHost & {
  /** Sends `emoji` as a reaction from world point (x, y) to everyone here, this tab included. */
  react(emoji: string, x: number, y: number): void;
};

/** The quick palette: whiteboard reactions, faces, status markers, and four voting dots. */
export const STAMPS: readonly { emoji: string; label: string }[] = [
  { emoji: "👍", label: "Thumbs up" },
  { emoji: "👎", label: "Thumbs down" },
  { emoji: "✅", label: "Check" },
  { emoji: "❌", label: "Cross" },
  { emoji: "❤️", label: "Heart" },
  { emoji: "⭐", label: "Star" },
  { emoji: "❓", label: "Question" },
  { emoji: "❗", label: "Exclamation" },
  { emoji: "💡", label: "Idea" },
  { emoji: "🔥", label: "Fire" },
  { emoji: "👀", label: "Eyes" },
  { emoji: "🎉", label: "Party" },
  { emoji: "👏", label: "Clap" },
  { emoji: "🙏", label: "Thanks" },
  { emoji: "🙌", label: "Raise hands" },
  { emoji: "🤝", label: "Handshake" },
  { emoji: "💯", label: "100" },
  { emoji: "🚀", label: "Rocket" },
  { emoji: "📌", label: "Pin" },
  { emoji: "⚠️", label: "Warning" },
  { emoji: "🚩", label: "Flag" },
  { emoji: "⚡", label: "Zap" },
  { emoji: "✨", label: "Sparkles" },
  { emoji: "🧠", label: "Brain" },
  { emoji: "😀", label: "Grin" },
  { emoji: "😂", label: "Laugh" },
  { emoji: "😍", label: "Love it" },
  { emoji: "😎", label: "Cool" },
  { emoji: "🥳", label: "Celebrate" },
  { emoji: "🤔", label: "Thinking" },
  { emoji: "😮", label: "Wow" },
  { emoji: "🤯", label: "Mind blown" },
  { emoji: "😅", label: "Sweat smile" },
  { emoji: "😢", label: "Sad" },
  { emoji: "😭", label: "Cry" },
  { emoji: "😡", label: "Angry" },
  { emoji: "🔴", label: "Red dot" },
  { emoji: "🟡", label: "Yellow dot" },
  { emoji: "🟢", label: "Green dot" },
  { emoji: "🔵", label: "Blue dot" },
];

const stampKind: ToolOption = {
  key: "kind",
  label: "Stamp picker",
  default: "emoji",
  choices: [
    { value: "emoji", label: "Emoji" },
    { value: "sticker", label: "Classic" },
  ],
};

const stampEmoji: ToolOption = {
  key: "emoji",
  label: "Emoji",
  default: "👍",
  cells: true,
  shown: (values) => values[stampKind.key] !== "sticker",
  choices: STAMPS.map(({ emoji, label }) => ({ value: emoji, label, emoji })),
};

/** Separate picker for the hand-drawn animated pixel stickers; writes the same `emoji` slot. */
const stampSticker: ToolOption = {
  key: "emoji",
  label: "Classic stickers",
  default: "👍",
  cells: true,
  shown: (values) => values[stampKind.key] === "sticker",
  choices: STICKERS.map(({ id, label, frames, width }) => ({
    value: id,
    label,
    icon: paletteIcon(frames[0] as Uint8Array, width),
  })),
};

const stampScale: ToolOption = {
  key: "scale",
  label: "Stamp size",
  default: 2,
  choices: [2, 3, 4].map((s) => ({ value: s, label: `${s}×` })),
};

const stampMode: ToolOption = {
  key: "mode",
  label: "Stamp mode",
  default: "stick",
  shown: (values) => values[stampKind.key] !== "sticker",
  choices: [
    { value: "stick", label: "Stick" },
    { value: "react", label: "React" },
  ],
};

const blank = ".".repeat(16);

/**
 * Stick: press to place the chosen emoji as a one-emoji `text` shape centered on the pointer, drag
 * to position it, release to commit. React: a tap sends it as a reaction; nothing is stored. A
 * sticker always sticks, as a `sticker` shape.
 */
export function stampTool(host: StampHost): Tool {
  let shape: NewShape | undefined;
  /** A React press waiting for its release. */
  let reacting = false;
  let lastKind = "emoji";
  let lastEmoji = "👍";
  let lastSticker = STICKERS[0]?.id ?? "construction";

  // Switching between the Emoji and Classic pickers restores the last choice in that picker.
  subscribe(() => {
    const opts = getState().options.stamp;
    if (!opts) return;
    const kind = String(opts.kind ?? "emoji");
    const current = String(opts.emoji ?? lastEmoji);
    if (kind !== lastKind) {
      lastKind = kind;
      if (kind === "sticker" && !getSticker(current)) {
        setToolOption("stamp", "emoji", lastSticker);
      } else if (kind !== "sticker" && getSticker(current)) {
        setToolOption("stamp", "emoji", lastEmoji);
      }
      return;
    }
    if (getSticker(current)) lastSticker = current;
    else lastEmoji = current;
  });

  const place = (x: number, y: number) => {
    if (!shape) return;
    const sticker = getSticker(shape.sticker);
    const k = stickerScale(shape.scale);
    const { width, height } = sticker
      ? { width: sticker.width * k, height: sticker.height * k }
      : textSize(shape.text ?? "", shape.scale ?? 1);
    shape.x = x - Math.floor(width / 2);
    shape.y = y - Math.floor(height / 2);
    host.setDrafts([draft(shape)]);
  };
  const end = () => {
    shape = undefined;
    reacting = false;
    host.setDrafts([]);
  };

  return {
    id: "stamp",
    label: "Stamp",
    shortcut: "S",
    options: [stampKind, stampEmoji, stampSticker, stampScale, stampMode],
    icon: pixelIcon([
      blank,
      "......kkkk......",
      ".....kggggk.....",
      ".....kggggk.....",
      ".....kggggk.....",
      "......kggk......",
      "......kggk......",
      "......kggk......",
      "..kkkkkkkkkkkk..",
      ".kssssssssssssk.",
      ".kssssssssssssk.",
      ".kkkkkkkkkkkkkk.",
      ".krrrrrrrrrrrrk.",
      "..kkkkkkkkkkkk..",
      blank,
      blank,
    ]),
    down(event) {
      if (event.button === "eraser") return;
      const stamp = option<string>("stamp", stampEmoji);
      const scale = option<number>("stamp", stampScale);
      if (getSticker(stamp)) {
        shape = { type: "sticker", x: 0, y: 0, sticker: stamp, scale };
      } else if (option<string>("stamp", stampMode) === "react") {
        reacting = true;
        return;
      } else {
        shape = { type: "text", x: 0, y: 0, text: stamp, scale, stroke: colors(event).act };
      }
      place(event.x, event.y);
    },
    move(event) {
      place(event.x, event.y);
    },
    // A reaction goes on release, so a pinch that starts with this finger sends nothing.
    up(event) {
      if (reacting) host.react(option<string>("stamp", stampEmoji), event.x, event.y);
      else if (shape) {
        place(event.x, event.y);
        host.doc.add(shape);
      }
      end();
    },
    cancel: end,
  };
}
