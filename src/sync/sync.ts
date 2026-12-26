import * as Y from "yjs";

// Yjs sync over any transport (SPEC "Networking"). One binary message kind per byte tag: a
// state vector asks for what the sender lacks, an update carries it.

export type Transport = {
  /** Sends to one peer, or to every connected peer when `peer` is omitted. */
  send(data: Uint8Array, peer?: string): void;
  onMessage(fn: (data: Uint8Array, peer: string) => void): void;
  onPeerJoin(fn: (peer: string) => void): void;
};

const STATE_VECTOR = 0;
const UPDATE = 1;
export const RESYNC_MS = 30_000;

function frame(tag: number, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(body.length + 1);
  out[0] = tag;
  out.set(body, 1);
  return out;
}

/** Asks a peer for whatever `ydoc` lacks; sent on join, every `RESYNC_MS`, and on resume. */
export function stateVectorMessage(ydoc: Y.Doc): Uint8Array {
  return frame(STATE_VECTOR, Y.encodeStateVector(ydoc));
}

/**
 * Keeps `ydoc` in step with the transport's peers until the returned function is called.
 * Remote updates are applied with this sync as their origin, so they never enter the local
 * undo stack and are not echoed back.
 */
export function syncDoc(ydoc: Y.Doc, transport: Transport, resyncMs = RESYNC_MS): () => void {
  const origin = {};
  let stopped = false;
  const sendStateVector = (peer?: string) => transport.send(stateVectorMessage(ydoc), peer);

  const onUpdate = (update: Uint8Array, from: unknown) => {
    if (from !== origin) transport.send(frame(UPDATE, update));
  };
  ydoc.on("update", onUpdate);

  transport.onPeerJoin((peer) => {
    if (!stopped) sendStateVector(peer);
  });
  transport.onMessage((data, peer) => {
    if (stopped || data.length === 0) return;
    const body = data.subarray(1);
    try {
      if (data[0] === STATE_VECTOR) {
        transport.send(frame(UPDATE, Y.encodeStateAsUpdate(ydoc, body)), peer);
      } else if (data[0] === UPDATE) {
        Y.applyUpdate(ydoc, body, origin);
      }
    } catch {
      // A malformed message from one peer must not break sync with the others.
    }
  });

  const timer = setInterval(() => sendStateVector(), resyncMs);

  return () => {
    stopped = true;
    clearInterval(timer);
    ydoc.off("update", onUpdate);
  };
}
