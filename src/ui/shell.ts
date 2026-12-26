import "./shell.css";
import { getCommand, isEnabled, onCommandsChanged, runCommand } from "../commands/registry";
import { iconImage, mirror, pixelIcon } from "./icon";
import { createMenus } from "./menus";
import { createPalette } from "./palette";
import { createStatus } from "./status";
import { createToolbox } from "./toolbox";
import { installTooltips } from "./tooltip";

const undoArt = [
  "................",
  "................",
  "................",
  "................",
  "...k............",
  "..kk............",
  ".kkkkkkkkk......",
  "..kk......kk....",
  "...k.......kk...",
  "............k...",
  "............k...",
  "...........kk...",
  ".......kkkkk....",
  "................",
  "................",
  "................",
];

function element(tag: string, className: string, ...children: (Node | string)[]): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children);
  return node;
}

/** An empty element that a later feature fills in. */
function slot(name: string): HTMLElement {
  const node = element("div", `slot-${name}`);
  node.dataset.slot = name;
  return node;
}

/** A button bound to a registered command: it runs it, and follows its label and enabled state. */
function command(id: string, icon: string): HTMLButtonElement {
  const button = element("button", "command", iconImage(icon)) as HTMLButtonElement;
  button.type = "button";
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

/** Builds the Paint window. Layout is CSS only: one DOM tree, two grid arrangements. */
export function mountShell(root: HTMLElement): void {
  const appIcon = iconImage(`${import.meta.env.BASE_URL}favicon.svg`);
  const { cells, titleMessage } = createStatus();
  const title = element(
    "header",
    "titlebar",
    appIcon,
    element("h1", "title", element("span", "document", "untitled - "), "Paint"),
    titleMessage,
    slot("connection"),
    slot("share"),
  );

  const menubar = element(
    "nav",
    "menubar",
    createMenus(),
    element(
      "div",
      "history",
      command("edit.undo", pixelIcon(undoArt)),
      command("edit.redo", pixelIcon(mirror(undoArt))),
    ),
  );
  menubar.ariaLabel = "Menu";

  const { toolbox, options } = createToolbox();
  const viewport = element("main", "viewport");
  viewport.dataset.slot = "canvas";

  const status = element("footer", "statusbar", ...cells, slot("people"));

  const frame = element("div", "window", title, menubar, toolbox, options, viewport);
  frame.append(createPalette(), status);
  frame.addEventListener("contextmenu", (event) => event.preventDefault());
  root.replaceChildren(frame);
  installTooltips(root);
}
