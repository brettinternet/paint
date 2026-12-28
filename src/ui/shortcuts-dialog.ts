import { allCommands, type Command, shortcuts } from "../commands/registry";
import { createDialog } from "./dialog";

export type ShortcutRow = { label: string; keys: readonly string[] };
export type ShortcutSection = { title: string; rows: ShortcutRow[] };

/** Pointer and touch input that no command carries, worded as chords so they render alike. */
const GESTURES: readonly ShortcutRow[] = [
  { label: "Pan", keys: ["Space+Drag", "Middle-drag", "Wheel", "Two-finger drag"] },
  { label: "Zoom", keys: ["Ctrl+Wheel", "Pinch"] },
  { label: "Draw with secondary color", keys: ["Right-drag"] },
  { label: "Constrain line, shape, or move", keys: ["Shift+Drag"] },
  { label: "Add to selection", keys: ["Shift+Click", "Shift+Drag"] },
  { label: "Move copies", keys: ["Alt+Drag"] },
  { label: "Marquee over a shape", keys: ["Ctrl+Drag"] },
  { label: "Select shape underneath", keys: ["Alt+Click"] },
  { label: "Temporary Select", keys: ["V+Drag"] },
  { label: "Context menu", keys: ["Right-click"] },
  { label: "Edit text or select within a group", keys: ["Double-click"] },
  { label: "Confirm text", keys: ["Escape", "Ctrl+Enter"] },
  { label: "Undo", keys: ["Two-finger tap"] },
  { label: "Redo", keys: ["Three-finger tap"] },
  { label: "Cancel stroke", keys: ["Esc"] },
];

const KEY_NAMES: Record<string, string> = {
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Escape: "Esc",
  Delete: "Del",
};

function sectionOf(command: Command): string {
  const prefix = command.id.split(".")[0];
  if (prefix === "tool") return "Tools";
  if (prefix === "edit" || prefix === "colors") return "Edit & Selection";
  return "File, View & Room";
}

/** Every registered shortcut grouped by section in registration order, then the gestures. */
export function shortcutSections(commands: readonly Command[] = allCommands()): ShortcutSection[] {
  const sections = new Map<string, ShortcutRow[]>(
    ["Tools", "Edit & Selection", "File, View & Room"].map((title) => [title, []]),
  );
  for (const command of commands) {
    const keys = shortcuts(command);
    if (keys.length === 0) continue;
    sections.get(sectionOf(command))?.push({ label: command.label.replace(/…$/, ""), keys });
  }
  return [
    ...[...sections]
      .filter(([, rows]) => rows.length > 0)
      .map(([title, rows]) => ({ title, rows })),
    { title: "Canvas & Gestures", rows: [...GESTURES] },
  ];
}

/** The keycaps of one chord: `Ctrl++` is Ctrl and `+`; named keys get their short names. */
export function keycaps(chord: string): string[] {
  const parts = chord.split("+");
  const caps = parts.at(-1) ? parts : [...parts.slice(0, -2), "+"];
  return caps.map((key) => KEY_NAMES[key] ?? key);
}

let dialog: HTMLDialogElement | undefined;
let list: HTMLElement;
let okButton: HTMLButtonElement;

function buildDialog(): HTMLDialogElement {
  const { dialog: node, body } = createDialog("Keyboard Shortcuts");

  list = document.createElement("div");
  list.className = "shortcuts";
  // Focusable so arrow keys and Page Down scroll it.
  list.tabIndex = 0;

  okButton = document.createElement("button");
  okButton.type = "button";
  okButton.className = "dialog-button";
  okButton.textContent = "OK";
  okButton.addEventListener("click", () => node.close());

  const actions = document.createElement("div");
  actions.className = "dialog-actions shortcuts-actions";
  actions.append(okButton);

  body.append(list, actions);
  return node;
}

function render(): void {
  list.replaceChildren(
    ...shortcutSections().map(({ title, rows }) => {
      const section = document.createElement("section");
      section.className = "shortcuts-section";
      const heading = document.createElement("h3");
      heading.className = "shortcuts-heading";
      heading.textContent = title;
      const table = document.createElement("dl");
      table.className = "shortcuts-list";
      for (const { label, keys } of rows) {
        const name = document.createElement("dt");
        name.textContent = label;
        const chords = document.createElement("dd");
        keys.forEach((chord, i) => {
          if (i > 0) chords.append(" ");
          const group = document.createElement("span");
          group.className = "shortcuts-chord";
          for (const cap of keycaps(chord)) {
            const kbd = document.createElement("kbd");
            kbd.textContent = cap;
            group.append(kbd);
          }
          chords.append(group);
        });
        table.append(name, chords);
      }
      section.append(heading, table);
      return section;
    }),
  );
}

/** Opens the dialog, listing the commands registered right now. */
export function openShortcuts(): void {
  dialog ??= buildDialog();
  render();
  list.scrollTop = 0;
  if (!dialog.open) dialog.showModal();
  okButton.focus();
}
