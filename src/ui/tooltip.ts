import { getCommand, shortcutText } from "../commands/registry";

const DELAY_MS = 500;

/**
 * The classic yellow tooltip for buttons bound to a command, shown on mouse hover only: label and
 * shortcut from the registry. Menu items already show both, so they get none.
 */
export function installTooltips(root: HTMLElement): void {
  const tip = document.createElement("div");
  tip.className = "tooltip";
  tip.role = "tooltip";
  tip.hidden = true;
  root.append(tip);

  let timer = 0;
  let target: HTMLElement | undefined;
  let x = 0;
  let y = 0;

  const hide = () => {
    clearTimeout(timer);
    target = undefined;
    tip.hidden = true;
  };

  const show = () => {
    const command = target?.dataset.command ? getCommand(target.dataset.command) : undefined;
    if (!command) return;
    const shortcut = shortcutText(command);
    tip.textContent = shortcut ? `${command.label} (${shortcut})` : command.label;
    tip.hidden = false;
    // Below the pointer like Windows, kept inside the viewport.
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const top = y + 20 + tip.offsetHeight > height ? y - tip.offsetHeight - 4 : y + 20;
    tip.style.left = `${Math.max(0, Math.min(x, width - tip.offsetWidth))}px`;
    tip.style.top = `${Math.max(0, top)}px`;
  };

  document.addEventListener("pointerover", (event) => {
    const next =
      event.pointerType === "mouse"
        ? (event.target as Element).closest<HTMLElement>("[data-command]:not(.menu-item)")
        : null;
    if (next === (target ?? null)) return;
    hide();
    if (!next) return;
    target = next;
    timer = window.setTimeout(show, DELAY_MS);
  });
  document.addEventListener("pointermove", (event) => {
    if (!tip.hidden) return;
    x = event.clientX;
    y = event.clientY;
  });
  for (const type of ["pointerdown", "keydown", "wheel"]) {
    document.addEventListener(type, hide, { capture: true, passive: true });
  }
}
