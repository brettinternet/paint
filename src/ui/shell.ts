import "./shell.css";
import { LOBBY, onRoomOpen } from "../room";
import { commandButton } from "./button";
import { iconImage, mirror, pixelIcon } from "./icon";
import { createMenus } from "./menus";
import { createPalette } from "./palette";
import { shareButton } from "./share";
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

const chatArt = [
  "................",
  "................",
  "...kkkkkkkkkk...",
  "..kwwwwwwwwwwk..",
  ".kwwwwwwwwwwwwk.",
  ".kwwkkkkkkkkwwk.",
  ".kwwwwwwwwwwwwk.",
  ".kwwkkkkkkwwwwk.",
  ".kwwwwwwwwwwwwk.",
  "..kwwwwwwwwwwk..",
  "...kkwwwwkkkk...",
  "....kwwwk.......",
  "....kwwk........",
  "....kwk.........",
  "....kk..........",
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

/** Builds the Paint window. Layout is CSS only: one DOM tree, two grid arrangements. */
export function mountShell(root: HTMLElement): void {
  const appIcon = iconImage(`${import.meta.env.BASE_URL}favicon.svg`);
  const { cells, titleMessage } = createStatus();
  const documentName = element("span", "document");
  const title = element(
    "header",
    "titlebar",
    appIcon,
    element("h1", "title", documentName, "Paint"),
    titleMessage,
    slot("count"),
    slot("connection"),
    shareButton(),
  );

  const chatButton = commandButton("room.chat", pixelIcon(chatArt));
  chatButton.hidden = true;
  const menubar = element(
    "nav",
    "menubar",
    createMenus(),
    element(
      "div",
      "history",
      chatButton,
      commandButton("edit.undo", pixelIcon(undoArt)),
      commandButton("edit.redo", pixelIcon(mirror(undoArt))),
    ),
  );
  menubar.ariaLabel = "Menu";

  const { toolbox, options, optionsToggle } = createToolbox();
  const notice = element("div", "notice", "Anyone can draw and erase here.");
  notice.role = "note";
  const viewport = element("main", "viewport", notice);
  viewport.dataset.slot = "canvas";
  onRoomOpen((room) => {
    const lobby = room.id === LOBBY;
    documentName.textContent = lobby ? "Public canvas - " : "untitled - ";
    notice.hidden = !lobby;
  });

  const status = element("footer", "statusbar", ...cells, slot("people"));

  const frame = element("div", "window", title, menubar, optionsToggle, toolbox, options, viewport);
  frame.append(createPalette(), status);
  frame.addEventListener("contextmenu", (event) => event.preventDefault());
  root.replaceChildren(frame);
  installTooltips(root);
}
