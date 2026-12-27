export type MenuName = "File" | "Edit" | "View" | "Room" | "Help";
export const MENUS: readonly MenuName[] = ["File", "Edit", "View", "Room", "Help"];

/**
 * One action, however it is invoked: menu item, keyboard shortcut, bound button, tooltip, and
 * status bar hint all read this record, so they cannot drift apart.
 */
export type Command = {
  id: string;
  label: string;
  /** Status bar text while the command is hovered; defaults to the label. */
  hint?: string;
  /** The menu that lists it, in registration order. */
  menu?: MenuName;
  /** Draws a Win98 etched divider before this item in its menu when it is not first. */
  separator?: boolean;
  /** A CSS color shown beside the label in menus. */
  swatch?: string;
  /** A pixel icon data URL shown after the swatch in menus. */
  icon?: string;
  /**
   * The first is displayed; every one triggers it. `Ctrl` means Ctrl or Cmd. Letters ignore case,
   * digits match the physical key (so `Shift+1` works on any layout), symbols such as `+` match
   * the character typed, whatever modifiers produced it, and named keys such as `ArrowLeft` match
   * `KeyboardEvent.key` with Shift exact.
   */
  shortcut?: string | readonly string[];
  enabled?(): boolean;
  run(): void;
};

/** The parts of a KeyboardEvent shortcuts read. */
export type KeyPress = Pick<
  KeyboardEvent,
  "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"
>;

type Chord = { mod: boolean; shift: boolean; alt: boolean; key: string };

const commands: Command[] = [];
const chords = new Map<Command, Chord[]>();
const listeners = new Set<() => void>();

function parse(shortcut: string): Chord {
  const parts = shortcut.split("+");
  // "+" alone or "Ctrl++" splits into trailing empty strings.
  const key = parts.at(-1) || "+";
  const mods = new Set(parts.slice(0, parts.at(-1) ? -1 : -2));
  return { mod: mods.has("Ctrl"), shift: mods.has("Shift"), alt: mods.has("Alt"), key };
}

function matches(chord: Chord, press: KeyPress): boolean {
  if (chord.mod !== (press.ctrlKey || press.metaKey) || chord.alt !== press.altKey) return false;
  const { key } = chord;
  if (/^\d$/.test(key)) {
    return (
      chord.shift === press.shiftKey &&
      (press.code === `Digit${key}` || press.code === `Numpad${key}`)
    );
  }
  if (/^[a-z]$/i.test(key) || key.length > 1) {
    return chord.shift === press.shiftKey && press.key.toLowerCase() === key.toLowerCase();
  }
  return press.key === key;
}

/** Registers `command` last, or just before the registered command `before` names. */
export function registerCommand(command: Command, before?: string): void {
  if (commands.some((c) => c.id === command.id)) {
    throw new Error(`command "${command.id}" already registered`);
  }
  const index = before === undefined ? -1 : commands.findIndex((c) => c.id === before);
  if (index < 0) commands.push(command);
  else commands.splice(index, 0, command);
  chords.set(command, shortcuts(command).map(parse));
  commandsChanged();
}

export function unregisterCommand(id: string): void {
  const index = commands.findIndex((c) => c.id === id);
  if (index < 0) return;
  chords.delete(commands[index] as Command);
  commands.splice(index, 1);
  commandsChanged();
}

export function getCommand(id: string): Command | undefined {
  return commands.find((c) => c.id === id);
}

/** Every registered command, in registration order. */
export function allCommands(): readonly Command[] {
  return commands;
}

export function menuCommands(menu: MenuName): Command[] {
  return commands.filter((c) => c.menu === menu);
}

/** Every shortcut that triggers the command, displayed one first. */
export function shortcuts(command: Command): readonly string[] {
  return typeof command.shortcut === "string" ? [command.shortcut] : (command.shortcut ?? []);
}

/** The displayed shortcut, if any. */
export function shortcutText(command: Command): string | undefined {
  return shortcuts(command)[0];
}

export function isEnabled(command: Command): boolean {
  return command.enabled?.() ?? true;
}

/** Runs the command if it is registered and enabled; returns whether it ran. */
export function runCommand(id: string): boolean {
  const command = getCommand(id);
  if (!command || !isEnabled(command)) return false;
  command.run();
  return true;
}

/** The command a key press triggers, enabled or not. */
export function commandForKey(press: KeyPress): Command | undefined {
  return commands.find((c) => chords.get(c)?.some((chord) => matches(chord, press)));
}

/** Tells surfaces that show enabled state to re-read it, for example after the undo stack changes. */
export function commandsChanged(): void {
  for (const listener of listeners) listener();
}

export function onCommandsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
