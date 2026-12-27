import { getCommand } from "../commands/registry";
import { menuItem, menuSeparator, wrap } from "./menus";

export type ContextMenu = {
  /**
   * Shows `items` (command ids, `"-"` for a separator) at client point (x, y), slid inside the
   * viewport. Unknown ids and leading, trailing, or doubled separators are left out.
   */
  open(x: number, y: number, items: readonly string[]): void;
  close(): void;
  readonly element: HTMLElement;
};

/**
 * A Win98 popup menu built from the command registry like the menu bar's, so labels, shortcuts, and
 * enabled state match. ArrowUp/ArrowDown/Home/End move, Enter or Space runs, and Esc, a pointer
 * press outside, the wheel, a resize, or focus leaving close it.
 */
export function createContextMenu(): ContextMenu {
  const popup = document.createElement("div");
  popup.className = "menu";
  popup.role = "menu";
  popup.ariaLabel = "Context menu";
  popup.tabIndex = -1;
  popup.hidden = true;
  popup.addEventListener("contextmenu", (event) => event.preventDefault());
  document.body.append(popup);

  const items = () => [...popup.querySelectorAll<HTMLButtonElement>(".menu-item")];

  function close(): void {
    if (popup.hidden) return;
    const focused = popup.contains(document.activeElement);
    popup.hidden = true;
    popup.replaceChildren();
    if (focused) (document.activeElement as HTMLElement | null)?.blur();
  }

  function open(x: number, y: number, ids: readonly string[]): void {
    const nodes: Node[] = [];
    let pendingSeparator = false;
    for (const id of ids) {
      if (id === "-") {
        pendingSeparator = nodes.length > 0;
        continue;
      }
      const command = getCommand(id);
      if (!command) continue;
      if (pendingSeparator) nodes.push(menuSeparator());
      pendingSeparator = false;
      nodes.push(menuItem(command, close));
    }
    if (!nodes.length) {
      close();
      return;
    }
    popup.replaceChildren(...nodes);
    popup.hidden = false;
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    popup.style.maxHeight = `${height}px`;
    popup.style.left = `${Math.max(0, Math.min(x, width - popup.offsetWidth))}px`;
    popup.style.top = `${Math.max(0, Math.min(y, height - popup.offsetHeight))}px`;
    popup.focus({ preventScroll: true });
  }

  popup.addEventListener("keydown", (event) => {
    const list = items();
    const index = list.indexOf(event.target as HTMLButtonElement);
    switch (event.key) {
      case "ArrowDown":
        list[index < 0 ? 0 : wrap(index + 1, list.length)]?.focus();
        break;
      case "ArrowUp":
        list[index < 0 ? list.length - 1 : wrap(index - 1, list.length)]?.focus();
        break;
      case "Home":
        list[0]?.focus();
        break;
      case "End":
        list.at(-1)?.focus();
        break;
      case "Enter":
      case " ":
        if (index >= 0) list[index]?.click();
        break;
      case "Escape":
        close();
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  });
  popup.addEventListener("focusout", (event) => {
    const next = event.relatedTarget as Node | null;
    if (next && !popup.contains(next)) close();
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!popup.contains(event.target as Node)) close();
    },
    true,
  );
  window.addEventListener("wheel", close, { capture: true, passive: true });
  window.addEventListener("resize", close);
  window.addEventListener("blur", close);

  return { open, close, element: popup };
}
