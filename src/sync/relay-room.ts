import { roomStore } from "../persist";
import { LOBBY, onRoomClose, onRoomOpen, type Room } from "../room";
import { openRelay, type Relay, relayKeys } from "./relay";

// The browser's side of the relay: follows the open room and the page's lifecycle. The client
// itself (./relay) stays free of DOM and IndexedDB code so the headless agent can bundle it.

const ignore = () => {};

/** Connects each room but the lobby to the relay at `baseUrl` once its stored state is applied. */
export function startRelay(
  baseUrl: string,
  changed: () => void,
  onRoomFull?: () => void,
): { up(): boolean; kill(): void } {
  const base = baseUrl.replace(/\/+$/, "");
  let room: Room | undefined;
  let relay: Relay | undefined;

  onRoomOpen((opened) => {
    room = opened;
    if (opened.id === LOBBY) return;
    Promise.all([relayKeys(opened.id), roomStore(opened)])
      .then(async ([keys, store]) => {
        if (room !== opened) return;
        const url = `${base}/room/${keys.name}`;
        const next = await openRelay({
          url,
          keys,
          doc: opened.doc.ydoc,
          store,
          changed,
          onRoomFull,
        });
        // Closing before the first sync rejects it; the browser never waits on it.
        next.ready.catch(ignore);
        if (room === opened) relay = next;
        else next.close();
      })
      .catch(ignore);
  });
  onRoomClose(() => {
    relay?.close();
    relay = undefined;
    room = undefined;
    changed();
  });

  // A new network invalidates the socket; coming back checks it and re-checks the log.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") relay?.resume();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) relay?.resume();
  });
  window.addEventListener("online", () => relay?.resume(true));
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    relay?.close();
    relay = undefined;
    room = undefined;
  });

  return {
    up: () => relay?.up ?? false,
    kill: () => relay?.kill(),
  };
}
