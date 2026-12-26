import { joinRoom } from "trystero";
import { onRoomClose, onRoomOpen, type Room } from "../room";
import { syncDoc } from "./sync";

// Loaded with a dynamic import after first paint. Any failure here leaves the app local-only.

const APP_ID = "brett.cloud/paint";
const ignore = () => {};

function join(room: Room): () => void {
  const peer = joinRoom({ appId: APP_ID }, room.id);
  peer.ready.catch(ignore);
  peer.onError(ignore);
  const action = peer.makeAction<Uint8Array>("sync");
  const stop = syncDoc(room.doc.ydoc, {
    send: (data, target) => {
      action.send(data, target ? { target } : undefined).catch(ignore);
    },
    onMessage: (fn) =>
      action.onMessage((data, { peerId }) => {
        if (data instanceof Uint8Array) fn(data, peerId);
      }),
    onPeerJoin: (fn) => peer.onPeerJoin(({ peerId }) => fn(peerId)),
  });
  return () => {
    stop();
    peer.leave().catch(ignore);
  };
}

export function startSync(): void {
  const leaves = new Map<Room, () => void>();
  onRoomOpen((room) => {
    try {
      leaves.set(room, join(room));
    } catch {
      // No WebRTC or WebCrypto: stay local.
    }
  });
  onRoomClose((room) => {
    leaves.get(room)?.();
    leaves.delete(room);
  });
}
