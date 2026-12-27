import { registerCommand } from "../commands/registry";
import { openConnect } from "./connect";
import { createDialog } from "./dialog";
import { BOT_ART, pixelIcon } from "./icon";
import { openShortcuts } from "./shortcuts-dialog";

const REPO_URL = "https://github.com/brettinternet/paint";
const APP_VERSION = import.meta.env.VITE_APP_VERSION ?? "dev";

let dialog: HTMLDialogElement | undefined;
let okButton: HTMLButtonElement;

function buildDialog(): HTMLDialogElement {
  const { dialog: node, body } = createDialog("About");

  const content = document.createElement("div");
  content.className = "about";

  const icon = document.createElement("img");
  icon.className = "about-icon";
  icon.src = `${import.meta.env.BASE_URL}favicon.svg`;
  icon.alt = "";
  icon.draggable = false;

  const title = document.createElement("p");
  title.className = "about-title";
  title.textContent = "Paint";

  const version = document.createElement("p");
  version.className = "about-version";
  version.textContent = `Version ${APP_VERSION}`;

  const link = document.createElement("a");
  link.className = "about-link";
  link.href = REPO_URL;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "github.com/brettinternet/paint";

  const info = document.createElement("div");
  info.className = "about-info";
  info.append(title, version, link);

  const header = document.createElement("div");
  header.className = "about-header";
  header.append(icon, info);

  const rule = document.createElement("hr");
  rule.className = "about-rule";

  okButton = document.createElement("button");
  okButton.type = "button";
  okButton.className = "dialog-button";
  okButton.textContent = "OK";
  okButton.addEventListener("click", () => node.close());

  const actions = document.createElement("div");
  actions.className = "dialog-actions";
  actions.append(okButton);

  content.append(header, rule, actions);
  body.append(content);
  return node;
}

function openAbout(): void {
  dialog ??= buildDialog();
  if (!dialog.open) dialog.showModal();
  okButton.focus();
}

export function registerHelpCommands(): void {
  registerCommand({
    id: "help.shortcuts",
    label: "Keyboard shortcuts…",
    hint: "Lists every keyboard shortcut and canvas gesture.",
    menu: "Help",
    shortcut: "?",
    run: openShortcuts,
  });
  registerCommand({
    id: "help.connect-agent",
    label: "Connect agent…",
    hint: "Shows how to connect an AI agent to this room.",
    menu: "Help",
    icon: pixelIcon(BOT_ART),
    run: openConnect,
  });
  registerCommand({
    id: "help.about",
    separator: true,
    label: "About",
    hint: "Shows information about Paint.",
    menu: "Help",
    run: openAbout,
  });
}
