import { expect, test } from "bun:test";
import { commandForKey, type KeyPress, registerCommand } from "./registry";

const press = (key: string, code: string, mods: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

for (const [id, shortcut] of [
  ["undo", "Ctrl+Z"],
  ["redo", ["Ctrl+Shift+Z", "Ctrl+Y"]],
  ["zoom-in", ["+", "="]],
  ["actual", "Ctrl+0"],
  ["fit", "Shift+1"],
  ["swap", "X"],
  ["home", "Home"],
  ["home-shift", "Shift+Home"],
] as const) {
  registerCommand({ id, label: id, shortcut, run: () => {} });
}

const idFor = (p: KeyPress) => commandForKey(p)?.id;

test("modifiers must match exactly, with Cmd standing in for Ctrl", () => {
  expect(idFor(press("z", "KeyZ", { ctrlKey: true }))).toBe("undo");
  expect(idFor(press("z", "KeyZ", { metaKey: true }))).toBe("undo");
  expect(idFor(press("Z", "KeyZ", { metaKey: true, shiftKey: true }))).toBe("redo");
  expect(idFor(press("y", "KeyY", { ctrlKey: true }))).toBe("redo");
  expect(idFor(press("z", "KeyZ"))).toBeUndefined();
  expect(idFor(press("x", "KeyX"))).toBe("swap");
  expect(idFor(press("X", "KeyX", { shiftKey: true }))).toBeUndefined();
  expect(idFor(press("x", "KeyX", { ctrlKey: true }))).not.toBe("swap");
  expect(idFor(press("Home", "Home"))).toBe("home");
  expect(idFor(press("Home", "Home", { shiftKey: true }))).toBe("home-shift");
});

test("digits match the physical key and symbols match the typed character", () => {
  expect(idFor(press("!", "Digit1", { shiftKey: true }))).toBe("fit");
  expect(idFor(press("1", "Digit1"))).toBeUndefined();
  expect(idFor(press("0", "Digit0", { ctrlKey: true }))).toBe("actual");
  expect(idFor(press("+", "Equal", { shiftKey: true }))).toBe("zoom-in");
  expect(idFor(press("+", "NumpadAdd"))).toBe("zoom-in");
  expect(idFor(press("=", "Equal"))).toBe("zoom-in");
  expect(idFor(press("+", "Equal", { ctrlKey: true, shiftKey: true }))).toBeUndefined();
});
