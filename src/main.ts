import { registerCoreCommands } from "./commands/core";
import {
  bindArchiveDrop,
  bindImagePaste,
  pasteClipboardImage,
  registerExportCommands,
  renderPlanPng,
} from "./commands/export";
import { runCommand } from "./commands/registry";
import { bindInput } from "./input/dom";
import { Input } from "./input/input";
import { startPersistence } from "./persist";
import { screenToWorld, worldToScreen } from "./render/camera";
import { Renderer } from "./render/renderer";
import { currentRoom, onRoomClose, onRoomOpen, startRooms } from "./room";
import { registerTools } from "./tools";
import { getActiveTool, getTools } from "./tools/registry";
import { registerHelpCommands } from "./ui/about";
import { bindActivity } from "./ui/activity";
import { createAgent, registerWebMcp } from "./ui/agent";
import { bindChat } from "./ui/chat";
import { bindConnection } from "./ui/connection";
import { createContextMenu } from "./ui/context-menu";
import { bindCursors } from "./ui/cursors";
import { authorOf, bindPresence } from "./ui/people";
import { registerShareCommands } from "./ui/share";
import { mountShell } from "./ui/shell";
import { bindShortcuts } from "./ui/shortcuts";
import { showMessage, showNotice, trackSelection, trackView } from "./ui/status";
import { getState, setState, subscribe } from "./ui/store";
import { createTextEditor } from "./ui/text-editor";

// Cancel browser pinch zoom everywhere: Safari emits gesture events; other browsers emit
// ctrl/meta wheel events.
for (const type of ["gesturestart", "gesturechange"]) {
  document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
}
document.addEventListener(
  "wheel",
  (event) => {
    if (event.ctrlKey || event.metaKey) event.preventDefault();
  },
  { passive: false },
);

startRooms();
// The renderer exists by the time a tool draws.
const tools = registerTools({
  get doc() {
    return currentRoom().doc;
  },
  setDrafts: (shapes) => {
    renderer.setDrafts(shapes);
    presence.setDrafts(shapes);
  },
  zoom: () => renderer.getCamera().zoom,
  query: (bounds) => renderer.query(bounds),
  setHidden: (ids) => renderer.setHidden(ids),
  setOverlay: (rects) => renderer.setOverlay(rects),
  setHover: (outline, grab) => {
    renderer.setHover(outline);
    cursors.setGrab(grab);
  },
  setErasePreview: (rects, pending) => renderer.setErasePreview(rects, pending),
  center: () => {
    const [w, h] = renderer.getSize();
    return screenToWorld(renderer.getCamera(), w / 2, h / 2);
  },
  pasteImage: () => pasteClipboardImage(renderer),
  openMenu: ([wx, wy], items) => {
    const rect = canvas.getBoundingClientRect();
    const [sx, sy] = worldToScreen(renderer.getCamera(), wx + 0.5, wy + 0.5);
    contextMenu.open(rect.left + sx, rect.top + sy, items);
  },
  setEditor: (edit) => editor.show(edit),
  react: (emoji, x, y) => presence.react(emoji, x, y),
  laser: (points, start) => presence.laser(points, start),
  showMessage,
});
mountShell(document.getElementById("app") as HTMLElement);
const contextMenu = createContextMenu();

const canvas = document.createElement("canvas");
const viewport = document.querySelector<HTMLElement>('[data-slot="canvas"]');
viewport?.append(canvas);
const renderer = new Renderer(canvas);
renderer.onCamera(() => contextMenu.close());
const cursors = bindCursors(canvas);
// Share commands register first so the Room menu starts with Share / Copy link / Show QR code.
registerShareCommands();
const { presence, peopleMenu } = bindPresence(canvas, renderer);
const editor = createTextEditor(canvas, renderer, tools.text);
bindChat(canvas, presence);
onRoomClose(() => tools.text.commit());
const showConnection = bindConnection(peopleMenu);
let detachSelect = () => {};
onRoomOpen((room) => {
  renderer.setDoc(room.doc);
  detachSelect();
  detachSelect = tools.select.attach(room.doc);
  room.doc.author = authorOf(presence.identity);
  trackSelection(room.doc);
});
presence.onIdentity((identity) => {
  currentRoom().doc.author = authorOf(identity);
});
startPersistence(renderer);
// After persistence, so each room it opens already has a stored-state promise to wait on.
bindActivity(renderer, presence, showNotice);
registerCoreCommands(renderer);
tools.select.registerCommands();
tools.fill.registerCommands();
registerExportCommands(renderer, tools.select.clearShapePreference);
registerHelpCommands();
if (viewport) bindArchiveDrop(viewport, renderer);
// The agent surface (SPEC "Agents"): `window.paint` and, where the browser has it, WebMCP.
const paint = createAgent({
  doc: () => currentRoom().doc,
  view: renderer,
  getSelection: () => getState().selection,
  setSelection: (ids) =>
    setState(ids.length ? { tool: "select", selection: [...ids] } : { selection: [] }),
  getIdentity: () => presence.identity,
  setIdentity: (identity) => presence.setIdentity(identity),
  showMessage,
  renderPng: renderPlanPng,
});
Object.assign(window, { paint });
registerWebMcp(paint, Reflect.get(document, "modelContext"));
bindImagePaste(renderer, tools.select);
const shortcuts = bindShortcuts({ isMenuOpen: () => !contextMenu.element.hidden });
trackView(canvas, renderer);
const input = new Input({
  view: renderer,
  tool: getActiveTool,
  undo: () => runCommand("edit.undo"),
  redo: () => runCommand("edit.redo"),
  onPanState: cursors.setPanState,
  onGesture: shortcuts.onGesture,
});
bindInput(canvas, input);
let activeTool = getState().tool;
subscribe(() => {
  const next = getState().tool;
  if (next === activeTool) return;
  activeTool = next;
  input.cancelGesture();
  input.leave();
  contextMenu.close();
});
onRoomClose(() => {
  input.reset();
  contextMenu.close();
});

// Networking never blocks drawing: load it after first paint and stay local if it fails.
requestAnimationFrame(() => {
  setTimeout(() => {
    import("./sync/trystero")
      .then(({ startSync }) => {
        const { killConnections } = startSync(presence, showConnection, () =>
          showMessage("Room is full; newer changes stay local"),
        );
        if (import.meta.env.DEV) Object.assign(paint, { killConnections });
      })
      .catch(() => showConnection({ kind: "failed", reason: "relay" }));
  });
});

// Offline start and installability (src/sw.js). `updateViaCache: "none"` checks the script past
// the HTTP cache on every load.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: "none" })
    .catch(() => {});
}

if (import.meta.env.DEV) {
  const seed = Number(new URLSearchParams(location.search).get("seed"));
  if (seed > 0) {
    const { seedBoard } = await import("./dev/seed");
    seedBoard(currentRoom().doc, seed);
  }
  // Dev hooks for scripts/device-check.ts and scripts/demo.ts; a production build has none.
  Object.defineProperties(
    paint,
    Object.getOwnPropertyDescriptors({
      getState,
      setState,
      getTools,
      get doc() {
        return currentRoom().doc;
      },
      renderer,
      presence,
      input,
      runCommand,
      showMessage,
    }),
  );
}
