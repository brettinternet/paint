import { commandForKey, isEnabled } from "../commands/registry";
import { isEditable } from "../input/dom";

/** Dispatches key presses to the command registry, except while a text field has focus. */
export function bindShortcuts(): void {
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || isEditable(event.target)) return;
    const command = commandForKey(event);
    if (!command) return;
    // Claim the key even when disabled, so Ctrl+0 never falls through to browser zoom.
    event.preventDefault();
    if (isEnabled(command)) command.run();
  });
}
