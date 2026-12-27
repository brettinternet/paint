import {
  type Command,
  getCommand,
  isEnabled,
  MENUS,
  menuCommands,
  onCommandsChanged,
  shortcutText,
} from "../commands/registry";
import { iconImage } from "./icon";

export function wrap(index: number, length: number): number {
  return (index + length) % length;
}

/**
 * One Win98 menu row for `command`: icon or swatch, label, shortcut, and enabled state as of now.
 * Activating it calls `close`, then runs the command if it is still enabled.
 */
export function menuItem(command: Command, close: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "menu-item";
  button.role = "menuitem";
  button.tabIndex = -1;
  button.dataset.command = command.id;
  button.ariaDisabled = String(!isEnabled(command));
  const label = document.createElement("span");
  label.textContent = command.label;
  if (command.icon) label.prepend(iconImage(command.icon));
  if (command.swatch) {
    const swatch = document.createElement("span");
    swatch.className = "menu-swatch";
    swatch.style.background = command.swatch;
    label.prepend(swatch);
  }
  const shortcut = document.createElement("span");
  shortcut.className = "menu-shortcut";
  shortcut.textContent = shortcutText(command) ?? "";
  button.append(label, shortcut);
  button.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") button.focus({ preventScroll: true });
  });
  button.addEventListener("click", () => {
    const current = getCommand(command.id);
    if (!current || !isEnabled(current)) return;
    close();
    (document.activeElement as HTMLElement | null)?.blur();
    current.run();
  });
  return button;
}

export function menuSeparator(): HTMLHRElement {
  const sep = document.createElement("hr");
  sep.className = "menu-separator";
  sep.role = "separator";
  return sep;
}

/**
 * The menu bar: one Win98 dropdown per menu, rebuilt from the command registry each time it opens
 * so labels, shortcuts, and enabled state are current. Operable by mouse, touch, and keyboard.
 */
export function createMenus(): HTMLElement {
  const bar = document.createElement("div");
  bar.className = "menus";
  bar.role = "menubar";

  const popup = document.createElement("div");
  popup.className = "menu";
  popup.role = "menu";
  popup.hidden = true;

  let openIndex = -1;
  /** The open menu was opened by hovering its title, so a click on that title keeps it open. */
  let hoverOpened = false;

  const titles = MENUS.map((name, index) => {
    const title = document.createElement("button");
    title.type = "button";
    title.className = "menu-title";
    title.id = `menu-${name.toLowerCase()}`;
    title.role = "menuitem";
    title.ariaHasPopup = "menu";
    title.ariaExpanded = "false";
    title.textContent = name;
    title.addEventListener("click", (event) => {
      if (openIndex === index && !hoverOpened) close();
      else if (openIndex !== index) open(index, event.detail === 0 ? "first" : undefined);
      hoverOpened = false;
    });
    // Hovering another title switches menus; a tap enters too, so only the mouse counts.
    title.addEventListener("pointerenter", (event) => {
      if (event.pointerType !== "mouse" || openIndex < 0 || openIndex === index) return;
      open(index);
      hoverOpened = true;
    });
    return title;
  });
  bar.append(...titles, popup);

  const items = () => [...popup.querySelectorAll<HTMLButtonElement>(".menu-item")];
  const empty = (index: number) => menuCommands(MENUS[index] ?? "File").length === 0;

  function open(index: number, focus?: "first" | "last"): void {
    const title = titles[index];
    if (!title || empty(index)) return;
    close();
    openIndex = index;
    title.ariaExpanded = "true";
    popup.setAttribute("aria-labelledby", title.id);
    const nodes: Node[] = [];
    menuCommands(MENUS[index] ?? "File").forEach((command, i) => {
      if (i > 0 && command.separator) nodes.push(menuSeparator());
      nodes.push(menuItem(command, close));
    });
    popup.replaceChildren(...nodes);
    popup.hidden = false;
    // Below the title, slid left as needed so it never extends past the viewport.
    const rect = title.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    popup.style.top = `${rect.bottom}px`;
    popup.style.left = `${Math.max(0, Math.min(rect.left, width - popup.offsetWidth))}px`;
    popup.style.maxHeight = `${window.innerHeight - rect.bottom}px`;
    const list = items();
    (focus === "last" ? list.at(-1) : focus === "first" ? list[0] : undefined)?.focus();
  }

  function close(): void {
    if (openIndex < 0) return;
    const title = titles[openIndex];
    if (title) title.ariaExpanded = "false";
    hoverOpened = false;
    openIndex = -1;
    popup.hidden = true;
    popup.replaceChildren();
  }

  bar.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    const titleIndex = titles.indexOf(target as HTMLButtonElement);
    const list = items();
    const itemIndex = list.indexOf(target as HTMLButtonElement);
    const current = titleIndex >= 0 ? titleIndex : openIndex;
    const step = (delta: number) => {
      // Arrow across titles, skipping empty menus; an open menu follows the focus.
      let next = current;
      do next = wrap(next + delta, titles.length);
      while (empty(next) && next !== current);
      if (itemIndex >= 0 || openIndex >= 0) open(next, "first");
      else titles[next]?.focus();
    };
    switch (event.key) {
      case "ArrowLeft":
        step(-1);
        break;
      case "ArrowRight":
        step(1);
        break;
      case "ArrowDown":
        if (itemIndex >= 0) list[wrap(itemIndex + 1, list.length)]?.focus();
        else open(current, "first");
        break;
      case "ArrowUp":
        if (itemIndex >= 0) list[wrap(itemIndex - 1, list.length)]?.focus();
        else open(current, "last");
        break;
      case "Home":
      case "End":
        if (itemIndex < 0) return;
        (event.key === "Home" ? list[0] : list.at(-1))?.focus();
        break;
      case "Enter":
      case " ":
        if (itemIndex >= 0) target.click();
        else if (titleIndex >= 0) open(titleIndex, "first");
        else return;
        break;
      case "Escape": {
        if (openIndex < 0) return;
        const title = titles[openIndex];
        close();
        title?.focus();
        break;
      }
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  });

  document.addEventListener(
    "pointerdown",
    (event) => {
      if (openIndex >= 0 && !bar.contains(event.target as Node)) close();
    },
    true,
  );
  bar.addEventListener("focusout", (event) => {
    const next = event.relatedTarget as Node | null;
    if (next && !bar.contains(next)) close();
  });
  window.addEventListener("resize", close);

  const render = () => {
    titles.forEach((title, index) => {
      title.ariaDisabled = String(empty(index));
    });
  };
  onCommandsChanged(render);
  render();
  return bar;
}
