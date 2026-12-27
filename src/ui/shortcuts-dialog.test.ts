import { expect, test } from "bun:test";
import { allCommands, type Command, commandForKey, menuCommands } from "../commands/registry";
import { registerHelpCommands } from "./about";
import { keycaps, shortcutSections } from "./shortcuts-dialog";

test("? opens Keyboard shortcuts, listed first in the Help menu", () => {
  registerHelpCommands();
  // Most layouts need Shift for "?"; symbols match the typed character whatever the modifiers.
  const press = { key: "?", code: "Slash", ctrlKey: false, metaKey: false, altKey: false };
  expect(commandForKey({ ...press, shiftKey: true })?.id).toBe("help.shortcuts");
  expect(commandForKey({ ...press, shiftKey: false })?.id).toBe("help.shortcuts");
  expect(menuCommands("Help").map((c) => c.id)).toEqual([
    "help.shortcuts",
    "help.connect-agent",
    "help.about",
  ]);
  expect(allCommands().some((c) => c.id === "help.shortcuts")).toBe(true);
});

test("sections group every shortcut by command id, with all alternatives, then gestures", () => {
  const command = (id: string, label: string, shortcut?: string | string[]): Command => ({
    id,
    label,
    ...(shortcut ? { shortcut } : {}),
    run: () => {},
  });
  const sections = shortcutSections([
    command("tool.pencil", "Pencil", "P"),
    command("edit.redo", "Redo", ["Ctrl+Shift+Z", "Ctrl+Y"]),
    command("edit.bring-to-front", "Bring to front"),
    command("colors.swap", "Swap colors", "X"),
    command("file.save-svg", "Save as SVG", "Ctrl+S"),
    command("view.zoom-in", "Zoom in", ["+", "="]),
    command("help.shortcuts", "Keyboard shortcuts…", "?"),
  ]);
  expect(sections.map((s) => s.title)).toEqual([
    "Tools",
    "Edit & Selection",
    "File, View & Room",
    "Canvas & Gestures",
  ]);
  expect(sections[0]?.rows).toEqual([{ label: "Pencil", keys: ["P"] }]);
  expect(sections[1]?.rows).toEqual([
    { label: "Redo", keys: ["Ctrl+Shift+Z", "Ctrl+Y"] },
    { label: "Swap colors", keys: ["X"] },
  ]);
  expect(sections[2]?.rows.map((r) => r.label)).toEqual([
    "Save as SVG",
    "Zoom in",
    "Keyboard shortcuts",
  ]);
  expect(sections[3]?.rows.length).toBeGreaterThan(0);
  expect(shortcutSections([]).map((s) => s.title)).toEqual(["Canvas & Gestures"]);
});

test("keycaps split chords, keep a literal plus, and shorten named keys", () => {
  expect(keycaps("Ctrl+Shift+Z")).toEqual(["Ctrl", "Shift", "Z"]);
  expect(keycaps("+")).toEqual(["+"]);
  expect(keycaps("Ctrl++")).toEqual(["Ctrl", "+"]);
  expect(keycaps("Shift+ArrowLeft")).toEqual(["Shift", "←"]);
  expect(keycaps("Escape")).toEqual(["Esc"]);
});
