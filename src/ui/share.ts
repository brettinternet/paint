import { registerCommand, runCommand } from "../commands/registry";
import { showMessage } from "./status";

const COPIED_MS = 2000;
/** The largest a QR module is drawn, in CSS px. */
const MAX_MODULE = 6;

let dialog: HTMLDialogElement | undefined;
let field: HTMLInputElement;
let copy: HTMLButtonElement;
let note: HTMLElement;
let qr: HTMLCanvasElement;
let copiedTimer = 0;

function button(label: string, className: string): HTMLButtonElement {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.textContent = label;
  return node;
}

function buildDialog(): HTMLDialogElement {
  const node = document.createElement("dialog");
  node.className = "dialog";
  node.ariaLabel = "Share";

  const caption = document.createElement("span");
  caption.textContent = "Share";
  const close = button("✕", "dialog-close");
  close.ariaLabel = "Close";
  close.addEventListener("click", () => node.close());
  const title = document.createElement("div");
  title.className = "dialog-title";
  title.append(caption, close);

  qr = document.createElement("canvas");
  qr.className = "qr";
  qr.role = "img";
  qr.ariaLabel = "QR code of the link";

  field = document.createElement("input");
  field.className = "field";
  field.readOnly = true;
  field.ariaLabel = "Room link";
  field.addEventListener("focus", () => field.select());
  copy = button("Copy", "dialog-button");
  copy.addEventListener("click", () => copyLink());
  const row = document.createElement("div");
  row.className = "share-link";
  row.append(field, copy);

  note = document.createElement("p");
  note.className = "dialog-note";
  note.role = "status";

  const body = document.createElement("div");
  body.className = "dialog-body";
  body.append(qr, row, note);
  node.append(title, body);

  // Keys stay in the dialog rather than reaching the canvas shortcuts behind it.
  node.addEventListener("keydown", (event) => event.stopPropagation());
  // A click on the backdrop lands on the dialog element itself.
  node.addEventListener("click", (event) => {
    if (event.target === node) node.close();
  });
  // Back and forward can change rooms under it; its link would be stale.
  addEventListener("hashchange", () => node.close());
  document.body.append(node);
  return node;
}

/** Opens the share dialog with the current link selected. */
function openDialog(): HTMLDialogElement {
  dialog ??= buildDialog();
  const url = location.href;
  field.value = url;
  note.textContent = "";
  copy.textContent = "Copy";
  qr.hidden = true;
  if (!dialog.open) dialog.showModal();
  field.focus();
  field.select();
  // The encoder stays out of the entry chunk until someone shares.
  import("./qr").then(({ drawQr }) => {
    if (field.value !== url) return;
    drawQr(qr, url);
    const room = Math.min(innerWidth, innerHeight) - 64;
    const scale = Math.max(1, Math.min(MAX_MODULE, Math.floor(room / qr.width)));
    qr.style.width = qr.style.height = `${qr.width * scale}px`;
    qr.hidden = false;
  });
  return dialog;
}

/** Copies the link; if the clipboard refuses, leaves it selected in the dialog and says so. */
async function copyLink(): Promise<void> {
  const url = location.href;
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    openDialog();
    note.textContent = "Copy blocked. Copy the selected link instead.";
    return;
  }
  if (dialog?.open) {
    copy.textContent = "Copied";
    clearTimeout(copiedTimer);
    copiedTimer = window.setTimeout(() => (copy.textContent = "Copy"), COPIED_MS);
  } else {
    showMessage("Link copied");
  }
}

function share(): void {
  if (typeof navigator.share !== "function") {
    openDialog();
    return;
  }
  // Rejects when the sheet is dismissed; nothing to do then.
  navigator.share({ url: location.href }).catch(() => {});
}

export function registerShareCommands(): void {
  registerCommand({
    id: "room.share",
    label: "Share",
    hint: "Shares the link to this room.",
    menu: "Room",
    run: share,
  });
  registerCommand({
    id: "room.copy-link",
    label: "Copy link",
    hint: "Copies the link to this room.",
    menu: "Room",
    run: () => void copyLink(),
  });
  registerCommand({
    id: "room.qr",
    label: "Show QR code",
    hint: "Shows a QR code to join this room from another device.",
    menu: "Room",
    run: openDialog,
  });
}

/** The title bar's Share button. */
export function shareButton(): HTMLButtonElement {
  const node = button("Share", "share");
  node.dataset.command = "room.share";
  node.addEventListener("click", () => runCommand("room.share"));
  return node;
}
