import { expect, test } from "bun:test";
import { type ConnectionInputs, connectionState } from "./connection";

const base: ConnectionInputs = {
  online: true,
  relays: 0,
  relayLog: false,
  peers: 0,
  relayPeople: 0,
  relayFailed: false,
  unreachable: false,
};
const state = (inputs: Partial<ConnectionInputs>) => connectionState({ ...base, ...inputs });

test("each state comes from the right inputs", () => {
  expect(state({})).toEqual({ kind: "connecting" });
  expect(state({ relays: 2 })).toEqual({ kind: "alone" });
  expect(state({ relays: 2, peers: 1 })).toEqual({ kind: "connected", count: 2 });
  // Peers already connected stay connected while relays come and go.
  expect(state({ relays: 0, peers: 3 })).toEqual({ kind: "connected", count: 4 });
  expect(state({ relayFailed: true })).toEqual({ kind: "failed", reason: "relay" });
  expect(state({ relays: 1, unreachable: true })).toEqual({ kind: "failed", reason: "peer" });
});

test("a relay that opens after relay-failed clears it; offline wins over everything", () => {
  expect(state({ relayFailed: true, relays: 1 })).toEqual({ kind: "alone" });
  // The relay log reaching this device is enough to not be stuck, never needed to be usable.
  expect(state({ relayFailed: true, relayLog: true })).toEqual({ kind: "alone" });
  expect(state({ relayFailed: true, peers: 1 })).toEqual({ kind: "connected", count: 2 });
  expect(
    state({ online: false, relays: 5, peers: 2, relayFailed: true, unreachable: true }),
  ).toEqual({ kind: "offline" });
});

test("people present through the relay log count like peers", () => {
  // A person alone with a headless agent is not alone.
  expect(state({ relayLog: true, relayPeople: 1 })).toEqual({ kind: "connected", count: 2 });
  expect(state({ relays: 1, peers: 2, relayPeople: 1 })).toEqual({ kind: "connected", count: 4 });
  expect(state({ relayLog: true })).toEqual({ kind: "alone" });
});
