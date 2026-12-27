import { getCommand } from "../commands/registry";
import type { PaintDoc } from "../doc";
import { type Camera, screenToWorld } from "../render/camera";
import { getActiveTool, toolCommand } from "../tools/registry";
import { selectionHint } from "./blame";
import { getState, subscribe } from "./store";

const MESSAGE_MS = 4000;

const hint = document.createElement("div");
const coords = document.createElement("div");
const zoom = document.createElement("div");
/** The status bar's message on the wide layout; the title bar's on the phone layout. */
const messages = [document.createElement("div"), document.createElement("span")] as const;
let hovered: string | undefined;
let messageTimer = 0;
/** Whether the message showing is a background notice that any later message may replace. */
let noticing = false;
let doc: PaintDoc | undefined;
let offDoc = () => {};

function commandHint(id: string | undefined): string {
  const command = id ? getCommand(id) : undefined;
  return command ? (command.hint ?? command.label) : "";
}

function renderHint(): void {
  const selected = hovered ? [] : getState().selection.flatMap((id) => doc?.get(id) ?? []);
  hint.textContent =
    selectionHint(selected) || commandHint(hovered ?? toolCommand(getActiveTool()?.id ?? ""));
}

/** Follows `next`'s shapes for the selection line (size and author) in the hint cell. */
export function trackSelection(next: PaintDoc): void {
  offDoc();
  doc = next;
  offDoc = next.subscribe(renderHint);
  renderHint();
}

/** Shows `text` for a few seconds where the layout keeps transient messages. */
export function showMessage(text: string): void {
  clearTimeout(messageTimer);
  noticing = false;
  for (const message of messages) message.textContent = text;
  document.documentElement.toggleAttribute("data-message", text !== "");
  if (text) messageTimer = window.setTimeout(() => showMessage(""), MESSAGE_MS);
}

/** Shows `text` like `showMessage`, unless a message that is not itself a notice is showing. */
export function showNotice(text: string): void {
  if (messages[0].textContent && !noticing) return;
  showMessage(text);
  noticing = true;
}

/**
 * The status bar cells (hint, coordinates, zoom) and the title bar's message slot. The hint follows
 * the hovered or focused command, falling back to the selection, then the active tool.
 */
export function createStatus(): { cells: HTMLElement[]; titleMessage: HTMLElement } {
  const [statusMessage, titleMessage] = messages;
  hint.className = "hint";
  statusMessage.className = "message";
  titleMessage.className = "message";
  statusMessage.role = "status";
  titleMessage.role = "status";
  coords.className = "coords";
  zoom.className = "zoom";

  const hintCell = document.createElement("div");
  hintCell.className = "slot-hint";
  hintCell.append(hint, statusMessage);

  const track = (event: Event) => {
    const target = (event.target as Element | null)?.closest?.<HTMLElement>("[data-command]");
    const next =
      event.type === "pointerover" || event.type === "focusin"
        ? target?.dataset.command
        : undefined;
    if (next === hovered) return;
    hovered = next;
    renderHint();
  };
  for (const type of ["pointerover", "pointerout", "focusin", "focusout"]) {
    document.addEventListener(type, track);
  }
  subscribe(renderHint);
  renderHint();

  return { cells: [hintCell, coords, zoom], titleMessage };
}

/** Keeps the coordinates and zoom cells in step with the pointer over `canvas` and the camera. */
export function trackView(
  canvas: HTMLElement,
  view: { getCamera(): Camera; onCamera(fn: (camera: Camera) => void): void },
): void {
  let pointer: [number, number] | undefined;
  const render = () => {
    const camera = view.getCamera();
    zoom.textContent = `${Math.round(camera.zoom * 100)}%`;
    if (!pointer) {
      coords.textContent = "";
      return;
    }
    const [wx, wy] = screenToWorld(camera, pointer[0], pointer[1]);
    coords.textContent = `${Math.floor(wx)},${Math.floor(wy)}`;
  };
  canvas.addEventListener("pointermove", (event) => {
    const rect = canvas.getBoundingClientRect();
    pointer = [event.clientX - rect.left, event.clientY - rect.top];
    render();
  });
  canvas.addEventListener("pointerleave", () => {
    pointer = undefined;
    render();
  });
  view.onCamera(render);
  render();
}
