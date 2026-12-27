import { runCommand } from "../commands/registry";
import { currentRoom, isLobby } from "../room";
import { createDialog } from "./dialog";

const COPIED_MS = 2000;
const DOCS_URL = "https://github.com/brettinternet/paint#agents";

/** The deployment's `llms.txt` URL, stable whether the page URL has a trailing slash or not. */
export function llmsUrl(pageUrl: string, base = import.meta.env.BASE_URL ?? "/"): string {
  return new URL("llms.txt", `${new URL(pageUrl).origin}${base}`).href;
}

/** A paste-ready prompt that points any shell-capable agent at this room and its CLI guide. */
export function agentPrompt(url: string, guideUrl: string): string {
  return `Collaborate on this Paint board: ${url}\nInstructions: ${guideUrl} (or run \`npx -y painternet --skill\`).`;
}

/** The MCP client config that serves `url`'s room, as pretty JSON. */
export function mcpConfig(url: string): string {
  const server = {
    command: "npx",
    args: ["-y", "painternet", "mcp"],
    env: { PAINT_ROOM: url },
  };
  return JSON.stringify({ mcpServers: { paint: server } }, null, 2);
}

/**
 * The shell command that inspects `url`'s room. Single-quoted so nothing in a crafted link (`$`,
 * backticks, `!`) runs in the shell it is pasted into.
 */
export function inspectCommand(url: string): string {
  return `npx -y painternet inspect '${url.replaceAll("'", `'\\''`)}'`;
}

type Field = HTMLInputElement | HTMLTextAreaElement;
type Snippet<T extends Field = Field> = { field: T; copy: HTMLButtonElement };

let dialog: HTMLDialogElement | undefined;
let snippets: HTMLElement;
let lobby: HTMLElement;
let newRoomButton: HTMLButtonElement;
let note: HTMLElement;
let prompt: Snippet<HTMLTextAreaElement>;
let mcp: Snippet<HTMLTextAreaElement>;
let cli: Snippet<HTMLInputElement>;
let guideLink: HTMLAnchorElement;
let copiedTimer = 0;

function button(label: string): HTMLButtonElement {
  const node = document.createElement("button");
  node.type = "button";
  node.className = "dialog-button";
  node.textContent = label;
  return node;
}

function snippet<T extends Field>(
  label: string,
  field: T,
  name: string,
): { node: HTMLElement; snippet: Snippet<T> } {
  field.id = `paint-connect-${name}`;
  field.name = name;
  field.className = "field connect-field";
  field.readOnly = true;
  field.spellcheck = false;
  field.addEventListener("focus", () => field.select());
  const caption = document.createElement("label");
  caption.className = "dialog-label";
  caption.htmlFor = field.id;
  caption.textContent = label;
  const copy = button("Copy");
  const row = document.createElement("div");
  row.className = "share-link connect-row";
  row.append(field, copy);
  const node = document.createElement("div");
  node.className = "connect-snippet";
  node.append(caption, row);
  const result = { field, copy };
  copy.addEventListener("click", () => void copySnippet(result));
  return { node, snippet: result };
}

function buildDialog(): HTMLDialogElement {
  const { dialog: node, body } = createDialog("Connect agent");

  const promptArea = document.createElement("textarea");
  promptArea.rows = 5;
  const promptRow = snippet("Prompt", promptArea, "prompt");
  promptArea.classList.add("connect-prompt");
  const command = snippet("CLI", document.createElement("input"), "cli");
  const textarea = document.createElement("textarea");
  textarea.wrap = "off";
  const json = snippet("MCP server", textarea, "mcp");
  prompt = promptRow.snippet;
  cli = command.snippet;
  mcp = json.snippet;

  guideLink = document.createElement("a");
  guideLink.className = "about-link";
  guideLink.target = "_blank";
  guideLink.rel = "noopener noreferrer";
  guideLink.textContent = "llms.txt";

  const docs = document.createElement("a");
  docs.className = "about-link";
  docs.href = DOCS_URL;
  docs.target = "_blank";
  docs.rel = "noopener noreferrer";
  docs.textContent = "Agent docs";

  const links = document.createElement("div");
  links.className = "connect-links";
  links.append(guideLink, docs);

  snippets = document.createElement("div");
  snippets.className = "connect";
  snippets.append(promptRow.node, command.node, json.node, links);

  const notice = document.createElement("p");
  notice.className = "dialog-note";
  notice.textContent = "Agents connect only to private rooms.";
  newRoomButton = button("New room");
  newRoomButton.addEventListener("click", () => {
    // The room change closes the dialog (createDialog); reopen it with the new room's snippets.
    addEventListener("hashchange", openConnect, { once: true });
    runCommand("file.new-room");
  });
  const actions = document.createElement("div");
  actions.className = "dialog-actions";
  actions.append(newRoomButton);
  lobby = document.createElement("div");
  lobby.className = "connect";
  lobby.append(notice, actions);

  note = document.createElement("p");
  note.className = "dialog-note";
  note.role = "status";

  body.append(snippets, lobby, note);
  return node;
}

/** Copies one snippet; if the clipboard refuses, leaves it selected and says so. */
async function copySnippet({ field, copy }: Snippet): Promise<void> {
  try {
    await navigator.clipboard.writeText(field.value);
  } catch {
    field.focus();
    field.select();
    note.textContent = "Copy blocked. Copy the selected text instead.";
    return;
  }
  note.textContent = "";
  for (const other of [prompt, cli, mcp]) other.copy.textContent = "Copy";
  copy.textContent = "Copied";
  clearTimeout(copiedTimer);
  copiedTimer = window.setTimeout(() => (copy.textContent = "Copy"), COPIED_MS);
}

/** Opens the dialog for the current room; the Public Canvas gets a notice instead of snippets. */
export function openConnect(): void {
  dialog ??= buildDialog();
  const url = location.href;
  const guide = llmsUrl(url);
  const isPublic = isLobby(currentRoom().id);
  prompt.field.value = agentPrompt(url, guide);
  cli.field.value = inspectCommand(url);
  mcp.field.value = mcpConfig(url);
  mcp.field.rows = mcp.field.value.split("\n").length;
  guideLink.href = guide;
  for (const { copy } of [prompt, cli, mcp]) copy.textContent = "Copy";
  note.textContent = "";
  snippets.hidden = isPublic;
  lobby.hidden = !isPublic;
  if (!dialog.open) dialog.showModal();
  (isPublic ? newRoomButton : prompt.copy).focus();
}
