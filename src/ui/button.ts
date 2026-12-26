import { getCommand, isEnabled, onCommandsChanged, runCommand } from "../commands/registry";
import { iconImage } from "./icon";

/** A button bound to a registered command: it runs it, and follows its label and enabled state. */
export function commandButton(id: string, icon: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "command";
  button.append(iconImage(icon));
  button.dataset.command = id;
  button.addEventListener("click", () => runCommand(id));
  const render = () => {
    const registered = getCommand(id);
    button.ariaLabel = registered?.label ?? null;
    // aria-disabled rather than disabled, so a disabled command still gets its tooltip and hint.
    button.ariaDisabled = String(!registered || !isEnabled(registered));
  };
  onCommandsChanged(render);
  render();
  return button;
}
