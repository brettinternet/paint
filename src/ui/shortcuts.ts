import { commandForKey, isEnabled } from "../commands/registry";
import { isEditable } from "../input/dom";

/** Dispatches key presses to the command registry, except while a text field has focus. */
export function bindShortcuts(): void {
  const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform ?? "");
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || isEditable(event.target)) return;
    const command = commandForKey(event);
    if (!command) return;
    // Let the OS native paste chord fire a real `paste` event so clipboard pictures need no prompt.
    if (command.id === "edit.paste") {
      const nativePaste = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (nativePaste) return;
    }
    // Claim the key even when disabled, so Ctrl+0 never falls through to browser zoom.
    event.preventDefault();
    if (isEnabled(command)) command.run();
  });
}
