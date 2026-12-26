import { registerCommand } from "../commands/registry";
import { createDialog } from "./dialog";

const REPO_URL = "https://github.com/brettinternet/paint";

let dialog: HTMLDialogElement | undefined;
let okButton: HTMLButtonElement;

function buildDialog(): HTMLDialogElement {
  const { dialog: node, body } = createDialog("About Paint");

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

  const link = document.createElement("a");
  link.className = "about-link";
  link.href = REPO_URL;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "github.com/brettinternet/paint";

  const info = document.createElement("div");
  info.className = "about-info";
  info.append(title, link);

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
    id: "help.about",
    label: "About Paint",
    hint: "Shows information about Paint.",
    menu: "Help",
    run: openAbout,
  });
}
