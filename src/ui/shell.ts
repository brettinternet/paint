import "./shell.css";
import { iconImage, mirror, pixelIcon } from "./icon";
import { createPalette } from "./palette";
import { createToolbox } from "./toolbox";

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

function command(label: string, icon: string): HTMLButtonElement {
  const button = element("button", "command", iconImage(icon)) as HTMLButtonElement;
  button.type = "button";
  button.ariaLabel = label;
  button.title = label;
  button.disabled = true;
  return button;
}

/** Builds the Paint window. Layout is CSS only: one DOM tree, two grid arrangements. */
export function mountShell(root: HTMLElement): void {
  const appIcon = iconImage(`${import.meta.env.BASE_URL}favicon.svg`);
  const title = element(
    "header",
    "titlebar",
    appIcon,
    element("h1", "title", element("span", "document", "untitled - "), "Paint"),
    slot("connection"),
    slot("share"),
  );

  const menubar = element(
    "nav",
    "menubar",
    slot("menus"),
    element(
      "div",
      "history",
      command("Undo", pixelIcon(undoArt)),
      command("Redo", pixelIcon(mirror(undoArt))),
    ),
  );
  menubar.ariaLabel = "Menu";

  const { toolbox, options } = createToolbox();
  const viewport = element("main", "viewport");
  viewport.dataset.slot = "canvas";

  const status = element(
    "footer",
    "statusbar",
    slot("hint"),
    slot("coords"),
    slot("zoom"),
    slot("people"),
  );

  const frame = element("div", "window", title, menubar, toolbox, options, viewport);
  frame.append(createPalette(), status);
  frame.addEventListener("contextmenu", (event) => event.preventDefault());
  root.replaceChildren(frame);
}
